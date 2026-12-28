"use client";
import { useCallback, useEffect, useRef } from "react";
import { useStateHere } from "./useStateHere";
import { useSaveBeforeLeaving } from "./useSaveBeforeLeaving";
import {
  clearKeptOnceTaken,
  clubHeldKey,
  forgetSentAndOrder,
  holeSyncs,
  keepNotTaken,
  keptCopy,
  keptForThisCard,
  madeByKey,
  mayStartSend,
  NeverTaken,
  notTakenKey,
  pendingKey,
  RETRY_EVERY_MS,
  ReturnedRefusal,
  sendFate,
  serverHoldsAfter,
  shouldPoll,
  shouldRetry,
  syncStatus,
  toldCopy,
  unansweredKey,
  unsentHoles,
  type HoleSync,
  type KeptAs,
  type KeptCopy,
  type SyncStatus,
  type SendFate,
  type SendOutcome,
} from "@/lib/domain/pending-card";
import type { RefusalMarks } from "@/lib/domain/match-card-base";
import { cardAnswered, cardSent, cardToSend, clubHolds, clubNow as clubHoldsNow, heardLate, memoryFound, TakenLate, thrownAnswer, type ClubCard, type Unheard } from "@/lib/domain/club-card";
import type { KeptCell } from "@/lib/domain/kept-typing";
import { goneRoundKey, isRoundGoneAnswer, ROUND_GONE_EVENT } from "@/lib/domain/round-gone";
import { scoreRefusalWords } from "@/lib/domain/score-refusal";

/**
 * Keeps a card on the phone until the server has it.
 *
 * The scoring screen wrote on a debounce and kept the strokes nowhere but
 * React state. A scorer behind the 12th with no signal, who then locked their
 * phone or let the tab be evicted, LOST the holes they had entered — and the
 * screen went on showing them until it reloaded.
 *
 * The order here is the whole point: **write to the device, then try the
 * network.** Not the other way round, and not only on failure. A save that is
 * attempted first and stored second has a window — small, but exactly the size
 * of a tunnel between two holes — in which the only copy is in memory.
 *
 * `localStorage` rather than IndexedDB deliberately. One card is a handful of
 * numbers, it must survive a tab eviction rather than a reinstall, and a
 * synchronous write is what lets it happen before the request rather than
 * after an await.
 */

/**
 * WHOEVER DRAWS WHAT THIS PHONE KEEPS IS TOLD WHEN IT CHANGES (24 Dec 2026). `KeptCards` stands above a card on one screen and
 * read the phone once: a card refused there was on the phone and on no screen until the page was opened again, and one the
 * club had taken since still said "The club does not have this".
 */
const keptListeners = new Set<() => void>();
export function onKeptChange(hear: () => void): () => void {
  keptListeners.add(hear);
  return () => void keptListeners.delete(hear);
}
const keptChanged = (): void => [...keptListeners].forEach((hear) => hear());

/** The last word on a card, out of what its send threw; null where another try may yet change it. A send that got no answer at all is never one. */
function lastWordIn(thrown: unknown, refusedIs: "again" | "kept"): { fate: "forgotten" | "kept"; at: string } | null {
  if (thrown instanceof NeverTaken) return { fate: thrown.fate, at: thrown.at };
  if (!(thrown instanceof ReturnedRefusal)) return null;
  // A plain refusal carries no time of the club's, so it is this phone's.
  return sendFate({ ok: false, ...thrown.said }, refusedIs) === "kept" ? { fate: "kept", at: thrown.said.at || new Date().toISOString() } : null;
}

export interface PendingCard<T> {
  /** What to show, from domain/pending-card. */
  status: SyncStatus;
  /**
   * WHERE EACH HOLE IS — "On your phone", "Sent", "Not sent" (`holeSyncs`).
   *
   * From the same two values the sender works from and nothing else: the card
   * it holds to send, and what the last answered send read back from the
   * server. So a hole cannot read "Sent" while the queue still holds it.
   */
  holes: HoleSync[];
  /** The server's own words for the last refusal, or "" (`scoreRefusalWords`). */
  refusal: string;
  /** That refusal was the last word on this card: nothing is queued, and a press to try it again would be a promise nothing keeps. */
  noMoreTries: boolean;
  /** Record a change: kept on the device immediately, sent shortly after. */
  push: (value: T) => void;
  /** May this page keep a card on the phone? Not once it was left and what is there is not its own. For a caller that keeps something beside the copy. */
  mayKeep: () => boolean;
  /** Anything recovered from a previous visit, or null. */
  recovered: T | null;
  /** What the club held when that copy was made. Null: an older page made it, and it does not say. */
  recoveredOver: T | null;
  /**
   * Forget the recovered copy — the caller has taken it or rejected it. `open`: it has put a question about it to the
   * person, so what the club held then is still kept beside the card until the question is answered.
   */
  clearRecovered: (open?: boolean) => void;
  /**
   * The caller has the recovered copy and PUSHES IT IN THE SAME BREATH. It stays on the phone until that push writes over it:
   * taken off first (`clearRecovered`), a store with no room left could not take it back, and it was the only one.
   */
  takeUp: () => void;
  /**
   * Nothing is outstanding: the server's copy is the one being edited.
   *
   * For the end of a conflict where the scorer chose the server's card. There
   * is nothing left to send, so the queue has to be emptied — otherwise the
   * status line goes on warning about a card that was settled minutes ago, and
   * a warning that is always there is one nobody reads.
   *
   * Never for a card with a hole an older save may still change: that one is
   * pushed, and goes again (`ClubCard`). Whoever calls this has asked.
   */
  settle: (serverHolds: T) => void;
  /**
   * What the server holds, heard from somewhere other than the queue's own
   * send — the card a conflict came back with, or one a caller saved itself
   * (signing). Required knowledge for "Sent" to stay true.
   */
  heard: (serverHolds: T) => void;
  /**
   * A card of this one's the club refused for good on an earlier visit, still kept on the phone (`keptForThisCard`), and
   * the club's sentence. Read once, as the screen opens, and NEVER SENT by this hook. Null where there is a copy to send.
   */
  notTaken: { copy: T; words: string } | null;
  /** The caller has laid that copy on the card, as `value`: it is marked and said "Not saved", and still never sent. */
  showNotTaken: (value: T) => void;
  /**
   * WAS THAT THE LAST WORD on something this card does not hold: a result pressed beside the queue, or a card that was for
   * another pair? Where the club has none of it, it is kept on the phone first, as the queue's own is. False: it was not,
   * or this phone keeps none (the desk), or its store will not have it, and then the caller still has it to send.
   */
  letGo: (refused: { error?: string } & RefusalMarks, copy: unknown, kind?: KeptCopy["kind"]) => boolean;
  /** The same, asked from inside `send` of a copy that is not this card's: not the last word is a failed send, and the copy stays in the queue. */
  letGoOrThrow: (refused: { error: string } & RefusalMarks, copy: T) => void;
  /**
   * How the last send was answered, for a caller that draws the copy and not a card (`refusedIs: "kept"`); null while nothing
   * has answered, and for every other caller but where it `waits`. `wait`, `waits`: refused only for now, and why (`RefusalMarks`).
   * `words`: the club's own.
   */
  answered: { fate: SendFate; wait?: RefusalMarks["wait"]; waits?: true; words: string } | null;
  /**
   * Resolves when no card is on its way — at once, when none is.
   *
   * For the one caller that saves a card ITSELF, beside the queue: signing.
   * A save started while a queued one is still out carries the revision from
   * before it, and is answered as a conflict with the phone's own hole.
   */
  landed: () => Promise<void>;
  /**
   * The club answered that this round was DELETED (`round-gone.ts`): final. The holes stay on the phone and on the card,
   * nothing is sent again and no clock runs, until `done`.
   */
  gone: boolean;
  /** Done, on a deleted round's card: the phone's copy is forgotten. */
  done: () => void;
}

/** A refusal is said after "Not saved" (`syncStatus`, `HoleSyncWords`), so a sentence that opens with those words does not say them twice. */
const reasonOnly = (words: string): string => words.replace(/^Not saved\. /, "");

/** Two cards say the same on every hole either of them has. */
function sameCells(a: readonly unknown[], b: readonly unknown[]): boolean {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i += 1) if ((a[i] ?? null) !== (b[i] ?? null)) return false;
  return true;
}

/** The page that last put each card on the phone, by its key. Every page of this tab is here, one that was left included: its answers still come. */
const putBy = new Map<string, object>();

export function usePendingCard<T>({
  stageId,
  playerId,
  send,
  drawnFrom,
  cells,
  kept,
  copyKept = (value) => value,
  refusedIs,
  keepsTheAnswer,
  unheard,
  debounceMs = 600,
  enabled = true,
  holding = false,
  resultOut = false,
}: {
  stageId: string;
  playerId: string;
  /**
   * Attempt the write. Throw to signal failure. Answer `{ serverHolds }` with
   * the card as the server read it back after writing, wherever the save can:
   * that, not the send resolving, is what makes a hole "Sent".
   */
  send: (value: T) => Promise<SendOutcome<T>>;
  /**
   * The card as the server held it when this screen was drawn — every hole of
   * it is "Sent" until the phone changes one. Null for no card yet. REQUIRED,
   * so no caller can forget to say what the server already has.
   */
  drawnFrom: T | null;
  /** The card's holes, one value each, in order — what is compared hole by hole. */
  cells: (value: T) => readonly unknown[];
  /**
   * Whose phone this is and which match the card is for, written beside a copy the club will never take. Null: this
   * caller keeps none, and then an answer that asks for it is a refusal like any other, still in the queue. REQUIRED, so
   * no caller can forget to say.
   */
  kept: KeptAs | null;
  /** The copy as its record holds it, for a card that is a plain list of holes: what it had read goes with it, or no later card can be told from it. */
  copyKept?: (value: T) => unknown;
  /**
   * What a refusal with NO mark on it is (`sendFate`). `again`: the card is on the screen, where the person can put it right,
   * so it stays in the queue. `kept`: the copy's card is on no screen, so it is the last word. REQUIRED: neither is a safe guess.
   */
  refusedIs: "again" | "kept";
  /**
   * The club's answer to a copy it has on its record is kept on the phone until the person has read it (`toldCopy`). False
   * where a card on the screen says it there and then. REQUIRED, for the same reason.
   */
  keepsTheAnswer: boolean;
  /**
   * What the caller remembers of the scores sent and not answered for, where it keeps that itself (`useClubCard`): which holes
   * wait, and which are "Sent", is then worked out from it. Two answers to that marked a hole set aside as "On your phone".
   */
  unheard?: () => Unheard<KeptCell>;
  debounceMs?: number;
  enabled?: boolean;
  /**
   * Keep this card on the device and do not try the network yet.
   *
   * The device copy is still written on every change — that is `push`'s first
   * act and the reason this hook exists. What this suppresses is only the
   * request, for the one case where the server is CERTAIN to refuse it: a
   * tournament that takes whole cards, and a card that is not whole. Sending
   * anyway does not fail safely, it fails loudly and wrongly, because a
   * deliberate refusal is not a network error and the screen reports it as a
   * card that would not save.
   *
   * Distinct from `enabled`. That means the card cannot be written at all
   * (approved, locked); this means not yet. When it is over, what waited goes at
   * once (`due`).
   */
  holding?: boolean;
  /** It is held for a Final result on its way, which is what the card's line says. */
  resultOut?: boolean;
}): PendingCard<T> {
  const key = pendingKey(stageId, playerId);
  const heldKey = clubHeldKey(stageId, playerId);
  const madeKey = madeByKey(stageId, playerId);
  const keptKey = notTakenKey(stageId, playerId);

  const [queued, setQueued] = useStateHere(false);
  const [sending, setSending] = useStateHere(false);
  const [refused, setRefused] = useStateHere(false);
  const [held, setHeld] = useStateHere(false);
  const [online, setOnline] = useStateHere(true);
  const [recovered, setRecovered] = useStateHere<T | null>(null);
  const [recoveredOver, setRecoveredOver] = useStateHere<T | null>(null);
  /** The card the queue holds to send — `value` below, as something a render can read. Null: nothing waiting. */
  const [onPhone, setOnPhone] = useStateHere<T | null>(null);
  /** What the server last said it holds: as drawn, then as each answered send read it back. */
  const [onServer, setOnServer] = useStateHere<T | null>(drawnFrom);
  const [refusal, setRefusal] = useStateHere("");
  /** The last refusal was the last word on this card: nothing is queued, and `refusal` says why. The next hole clears it. */
  const [stopped, setStopped] = useStateHere(false);
  const [notTaken, setNotTaken] = useStateHere<{ copy: T; words: string } | null>(null);
  const [answered, setAnswered] = useStateHere<PendingCard<T>["answered"]>(null);
  /**
   * Refused only for now: what has to happen first is nothing a timer brings about, so the signal, the page brought back to the front
   * and the next opening try it. Not `moment`: another save landed first, nobody has anything to do, and it goes again on the clock.
   */
  const forNow = answered?.wait === "code" || answered?.wait === "later" || answered?.waits === true;
  /** The device would not take the last write — private browsing, or a full store. */
  const [unkept, setUnkept] = useStateHere(false);
  /** The club said the round was deleted: final (`round-gone.ts`). */
  const [gone, setGone] = useStateHere(false);
  const [, tick] = useStateHere(0);

  const value = useRef<T | null>(null);
  /**
   * THE CARD IN `value` HAS NOT BEEN ANSWERED FOR (19 Dec 2026). Only such a card is sent. An answered one went again each time
   * the signal came back, over what another phone had done to the match since: a hole cleared there was put back.
   */
  const waits = useRef(false);
  /**
   * THE CARD'S TURN CAME WHILE IT WAS HELD BACK (19 Dec 2026): its 0.6 seconds ran out, or the signal came back, and it was not
   * tried. Nothing then sent it when the holding was over. A hole tapped around a Final result the club refused sat up to 20
   * seconds, until the next retry, and never went if the page was closed first.
   */
  const due = useRef(false);
  /** The device copy as this screen last found or wrote it. */
  const onDevice = useRef<string | null>(null);
  /** What the club last said it holds (`onServer`), for `push`. */
  const clubNow = useRef<T | null>(drawnFrom);
  /** The club's card the copy on the phone was made over: fixed at the first change, until the club has that copy. */
  const madeOver = useRef<T | null>(null);
  const queuedAt = useRef(0);
  const lastAttempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The send that is out, as something to wait on — and null when none is. See `attempt`. */
  const inFlight = useRef<Promise<void> | null>(null);
  const latestAttempt = useRef<() => Promise<void>>(async () => {});
  const latestPush = useRef<(card: T) => void>(() => {});
  /** A question about this card is with the person: nothing goes until it is answered. */
  const asking = useRef(false);
  asking.current = held;
  // Through a ref: a caller's `cells` is a fresh arrow every render, and the send must not be rebuilt for it.
  const cellsOf = useRef(cells);
  cellsOf.current = cells;
  const keptNow = useRef(kept);
  keptNow.current = kept;
  const asKept = useRef(copyKept);
  asKept.current = copyKept;
  const holesOf = useCallback((card: T) => cellsOf.current(card) as readonly (KeptCell | null)[], []);
  /** The cards sent and not answered, with the club's: a hole put back over one is not "Sent" until the club has answered. */
  const known = useRef<ClubCard<KeptCell>>(clubHolds<KeptCell>([]));
  /** Sends are numbered: one given up on may be answered after a newer one was, and what it says of the club is then out of date. */
  const sends = useRef({ out: 0, answered: 0 });
  /** The last word on this card has been said (`stopped`), as the sends read it: no answer still to come has anything to send again. */
  const lastWord = useRef(false);
  /** The kept copy of this card (`keepNotTaken`) is on the screen: whatever goes from here on goes with it. */
  const laid = useRef(false);
  /** The copy the caller last let go of (`letGo`). Its send answers as one that is done with, and the club did not take it. */
  const letGoOf = useRef<unknown>(null);
  // Through a ref, as `cells` is.
  const callers = useRef(unheard);
  callers.current = unheard;
  /** The memory the holes are judged by: the caller's, where it keeps one. */
  const judged = useCallback((): ClubCard<KeptCell> => (callers.current ? { ...known.current, unheard: callers.current() } : known.current), []);
  /** This card against the club's: its holes that wait, and the read they wait against. */
  const against = useCallback(
    (card: T) => cardToSend<KeptCell>(holesOf(card), clubHoldsNow<KeptCell>(judged(), clubNow.current === null ? [] : holesOf(clubNow.current))),
    [holesOf, judged],
  );
  const holdsNow = useCallback((card: T) => {
    clubNow.current = card;
    setOnServer(card);
  }, [setOnServer]);
  /** This page, and whether it has been left. A save sent as it went goes on, and its answer still comes back here. */
  const page = useRef({ left: false });
  useEffect(() => {
    const me = page.current;
    me.left = false;
    return () => {
      me.left = true;
    };
  }, []);
  /**
   * IS THE COPY ON THE PHONE THIS PAGE'S OWN? Asked before anything is written or removed under the card's keys by an answer. A page
   * that was left is answered when the card may be open again and scored on: it took the newer copy off the phone, or wrote its own
   * older card over it, and a hole not sent yet was then on that screen only (26 Dec 2026). Two pages may put the same card there, so
   * a page that was left asks who did it as well. A store that cannot be read has nothing to lose.
   */
  const isOurs = useCallback((): boolean => {
    try {
      if (window.localStorage.getItem(key) !== onDevice.current) return false;
    } catch {
      return true;
    }
    return !page.current.left || (putBy.get(key) ?? page.current) === page.current;
  }, [key]);
  /** May this page keep a card on the phone? The page that is open always may. */
  const mayKeep = useCallback(() => !page.current.left || isOurs(), [isOurs]);
  /**
   * Left, and another page has put its card there since: that one has all this one had, so this page's older card is not sent over it.
   * With no such page this one goes on, for its last try may be the only one its last hole gets.
   */
  const passedOn = useCallback(() => page.current.left && (putBy.get(key) ?? page.current) !== page.current, [key]);
  /** The copy and what it was made over, gone together. */
  const takeOff = useCallback(() => {
    try {
      window.localStorage.removeItem(key);
      window.localStorage.removeItem(heldKey);
      window.localStorage.removeItem(madeKey);
      onDevice.current = null;
    } catch {
      /* a blocked store holds nothing to forget */
    }
  }, [key, heldKey, madeKey]);
  const forget = useCallback(() => {
    if (isOurs()) takeOff();
  }, [isOurs, takeOff]);

  /** Anything left from a previous visit means the last one did not finish. */
  useEffect(() => {
    setOnline(typeof navigator === "undefined" || navigator.onLine !== false);
    try {
      const raw = window.localStorage.getItem(key);
      onDevice.current = raw;
      if (raw) {
        const over = window.localStorage.getItem(heldKey);
        madeOver.current = over ? (JSON.parse(over) as T) : null;
        setRecoveredOver(madeOver.current);
        const found: unknown = JSON.parse(raw);
        setRecovered(found as T);
        // What was sent and not answered for before this page: with a match's copy, or beside a player's card (`useClubCard`).
        const before: unknown = Array.isArray(found) ? JSON.parse(window.localStorage.getItem(unansweredKey(stageId, playerId)) ?? "[]") : (found as { unheard?: unknown } | null)?.unheard;
        known.current = { ...known.current, unheard: memoryFound<KeptCell>(before) };
      } else if (keptNow.current) {
        const shelved = keptForThisCard(window.localStorage.getItem(keptKey), keptNow.current);
        if (shelved?.copy && typeof shelved.copy === "object") setNotTaken({ copy: shelved.copy as T, words: shelved.words });
      }
    } catch {
      // A malformed or unreadable entry is not worth failing a round over.
      // The card on the server is still there; this was only the safety net.
    }
  }, [key, heldKey, keptKey, stageId, playerId, setNotTaken, setOnline, setRecovered, setRecoveredOver]);

  const attempt = useCallback(async () => {
    // A deleted round is answered once and for good: nothing more is sent (`round-gone.ts`).
    if (gone) return;
    if (holding && waits.current) due.current = true;
    if (!enabled || holding || value.current === null || !waits.current) return;
    if (passedOn()) return;
    /**
     * ONE CARD ON ITS WAY AT A TIME (2026-10-13).
     *
     * A card is sent with the revision this phone last heard from the server,
     * and hears the new one only when the send comes back. Three things start
     * a send — the pause after a tap, the signal returning, the retry timer —
     * and nothing stopped a second starting while the first was out. The
     * second then carried the OLD revision; by the time it arrived the server
     * held the first, and answered that the card had changed underneath it.
     *
     * So on a connection that takes two seconds to save, a player who entered
     * the next hole inside those two seconds was told "This card changed while
     * you were out of signal — somebody else, usually the committee, edited
     * this card", by their own previous hole, and "Use theirs" threw the new
     * hole away. Measured in a browser the night it was found: asked at 0.9s
     * and 1.5s between holes, not at 2.5s.
     *
     * A send that is asked for while one is out is not started. It is not
     * lost either: when the one that is out comes back, whatever is NEWEST
     * goes next, with the revision that answer carried.
     */
    // …unless the one that is out has been out so long it is taken for lost
    // (`SEND_PATIENCE_MS`): one at a time must not become none at all.
    if (!mayStartSend({ out: inFlight.current !== null, outForMs: Date.now() - lastAttempt.current })) return;
    due.current = false;
    const sent = value.current;
    sends.current.out += 1;
    const n = sends.current.out;
    const save = { sent: holesOf(sent), read: against(sent).read, n };
    known.current = cardSent(known.current, save);
    let land: () => void = () => {};
    const done = new Promise<void>((resolve) => {
      land = resolve;
    });
    inFlight.current = done;
    lastAttempt.current = Date.now();
    setSending(true);
    let goAgain = false;
    /**
     * HEARD AFTER A NEWER ONE WAS (`heardLate`). It moves nothing here: not the screen, nor what the club is read as holding. But
     * unless it was refused it may have reached the club after the newer one too, so a hole put back over it goes once more. A
     * tap that took 21 seconds used to stay at the club after it had been taken off here. With nothing in the queue the screen
     * shows the club's card, and that is what goes. Where the last word on this card has been said, nothing does.
     */
    const late = (answer: { is: "taken" | "refused" | "lost" }) => {
      if (lastWord.current) return;
      const doubt = heardLate(known.current, save, answer);
      if (!doubt) return;
      known.current = doubt;
      const now = value.current ?? clubNow.current;
      if (asking.current || now === null || against(now).waits.length === 0) return;
      latestPush.current(now);
      goAgain = true;
    };
    try {
      const outcome = await send(sent);
      if (n < sends.current.answered) {
        late({ is: serverHoldsAfter(outcome, sent) === null ? "refused" : "taken" });
        return;
      }
      sends.current.answered = n;
      /**
       * The server answered and did NOT take the card.
       *
       * Returning early here is the whole fix. `send` used to resolve on a
       * conflict exactly as it does on success, so everything below ran: the
       * device copy was deleted and the queue cleared while the chooser was
       * still on screen. The scorer's holes then existed only in React state,
       * `queued` was false so nothing would ever retry, and the status line
       * said "Saved". Locking the phone lost them.
       */
      if (outcome === "held") {
        known.current = cardAnswered(known.current, n, { is: "refused" });
        setHeld(true);
        return;
      }
      // Not taken, and the card to go on with is in the queue already: nobody is asked, so it is retried like any other.
      if (outcome === "gone on") {
        known.current = cardAnswered(known.current, n, { is: "refused" });
        return;
      }
      // What the server says it holds now — read back from the row it wrote,
      // where the save can. Every "Sent" on the screen is measured against it.
      const holds = serverHoldsAfter(outcome, sent);
      if (holds !== null) holdsNow(holds);
      known.current = cardAnswered(known.current, n, { is: "taken", stored: [] });
      /**
       * THE SEND RESOLVED AND THE ROW DOES NOT SAY WHAT WAS SENT. Not landed,
       * whatever the answer called itself: the device copy stays, the queue
       * stays, and the holes that differ read "Not sent" with a reason — never
       * a quiet "Sent" over a record that says something else.
       */
      const theirsWins = typeof outcome === "object" && outcome.theirsWins === true;
      if (holds !== null && !theirsWins && !sameCells(cellsOf.current(holds), cellsOf.current(sent))) {
        setRefused(true);
        setRefusal("The club’s copy of this card does not say what this phone says");
        return;
      }
      setRefusal("");
      // Kept as not taken on an earlier try, and taken now: "The club does not have this" would be false from here on.
      if (keptNow.current && letGoOf.current !== sent) {
        try {
          if (clearKeptOnceTaken(window.localStorage, keptKey, keptCopy(keptNow.current, { copy: asKept.current(sent), words: "", at: "" }), laid.current)) keptChanged();
        } catch {
          /* a store that cannot be written goes on listing it, and it is the player's to remove */
        }
      }
      // The club has answered for what was sent: anything still on the phone is now made over this.
      madeOver.current = null;
      // A newer card was entered while this one was out. The device copy and
      // the queue are the NEWER card's — clearing them here would leave its
      // holes on neither the phone nor the server — and it goes next.
      if (value.current !== null && value.current !== sent) {
        waits.current = true;
        madeOver.current = clubNow.current;
        try {
          if (Array.isArray(madeOver.current) && isOurs()) window.localStorage.setItem(heldKey, JSON.stringify(madeOver.current));
        } catch {
          /* said when the card itself could not be kept */
        }
        goAgain = true;
        return;
      }
      // The club's card is the one on the screen: the signal coming back has nothing of this one to send again.
      if (theirsWins) value.current = null;
      // Cleared ONLY here. Anywhere else and there is a moment where neither
      // the device nor the server is holding the scorer's holes. And only the
      // copy THIS screen put there: one left and opened again keeps its newer
      // card under the same key, while this answer was still on its way.
      forget();
      waits.current = false;
      setQueued(false);
      setRefused(false);
      setHeld(false);
      // Nothing is waiting: what the phone shows is what the server holds.
      setOnPhone(null);
      queuedAt.current = 0;
      if (refusedIs === "kept") {
        // There is no card here to go on with, so an earlier send answered after this one has nothing to send again.
        lastWord.current = true;
        setAnswered({ fate: "taken", words: "" });
      } else setAnswered(null);
    } catch (e) {
      const last = lastWordIn(e, refusedIs);
      // The last word on a card is a refusal, whatever became of the words: the club holds nothing of it.
      const was = last ? ({ is: "refused" } as const) : thrownAnswer(e);
      if (e instanceof TakenLate || n < sends.current.answered) {
        late(was);
        return;
      }
      /**
       * THE LAST WORD ON THIS CARD (n13). No other try can change it, so it leaves the queue: the timer, the signal and the
       * next visit all find nothing to send. The holes stay on the screen, marked "Not saved", under the club's sentence.
       */
      if (last && (last.fate === "forgotten" || keptNow.current)) {
        const words = e instanceof Error ? e.message : "";
        sends.current.answered = n;
        known.current = cardAnswered(known.current, n, was);
        // Settled by the person while it was out.
        if (value.current === null) return;
        // A newer card was entered meanwhile: it has not been answered, so it goes, and gets an answer of its own.
        if (value.current !== sent) {
          goAgain = true;
          return;
        }
        try {
          // THE KEPT COPY FIRST, then the queue's goes. A store that will not have it leaves the queue's where it is: never
          // a moment on neither. And only the copy this screen put there.
          if (last.fate === "kept" && keptNow.current) keepNotTaken(window.localStorage, keptKey, keptCopy(keptNow.current, { copy: asKept.current(sent), words, at: last.at }));
          // The club's answer the same way, where no card is here to say it: written first, or a reload finds neither.
          if (last.fate === "forgotten" && keepsTheAnswer && keptNow.current) keepNotTaken(window.localStorage, keptKey, toldCopy(keptNow.current, { copy: sent, words, at: last.at || new Date().toISOString() }));
          forget();
        } catch {
          /* still under the queue's key, and sent again when the card is next opened */
        }
        if (last.fate === "kept") laid.current = true;
        // After both writes: whoever reads the phone now finds the copy in one place.
        if (last.fate === "kept" || keepsTheAnswer) keptChanged();
        value.current = null;
        waits.current = false;
        lastWord.current = true;
        madeOver.current = null;
        queuedAt.current = 0;
        setQueued(false);
        setRefused(false);
        setHeld(false);
        setStopped(true);
        setRefusal(reasonOnly(words));
        if (refusedIs === "kept") setAnswered({ fate: last.fate, words });
        return;
      }
      // Asked again each time, so a try that got no answer goes back to being tried on the clock.
      const said: RefusalMarks = e instanceof ReturnedRefusal ? e.said : {};
      if (said.waits) setAnswered({ fate: "again", waits: true, words: e instanceof Error ? e.message : "" });
      else setAnswered(refusedIs === "kept" && said.wait ? { fate: "again", wait: said.wait, words: e instanceof Error ? e.message : "" } : null);
      /**
       * A refusal is not an outage.
       *
       * If the server answered — a locked card, a closed round — retrying
       * cannot help, and telling the scorer it will send later would be a
       * promise nothing can keep. A network error leaves `refused` false and
       * stays in the queue.
       */
      const networkish =
        e instanceof TypeError ||
        (typeof navigator !== "undefined" && navigator.onLine === false);
      if (was.is === "refused") sends.current.answered = n;
      known.current = cardAnswered(known.current, n, was);
      /**
       * THE ROUND WAS DELETED (`round-gone.ts`): final, and not a refusal to retry. The copy stays where it is, and the
       * round is marked on the phone so the card that says it (`RoundGoneOnPhone`) can be found again after a reload.
       */
      if (!networkish && isRoundGoneAnswer(e instanceof Error ? e.message : "")) {
        setGone(true);
        try {
          if (window.localStorage.getItem(goneRoundKey(stageId)) === null) {
            window.localStorage.setItem(goneRoundKey(stageId), JSON.stringify({ stageId, players: [], pars: [], firstHole: 1 }));
            window.dispatchEvent(new Event(ROUND_GONE_EVENT));
          }
        } catch {
          /* the card on screen still says it */
        }
        return;
      }
      setRefused(!networkish);
      // The server's own sentence, said at the hole — when it gave one a golfer can act on.
      setRefusal(networkish ? "" : scoreRefusalWords(e));
    } finally {
      // Only its own mark: a send given up on may come back after a newer one
      // has gone out, and must not report the newer one as landed.
      if (inFlight.current === done) {
        inFlight.current = null;
        setSending(false);
      }
      land();
      // Through the ref, not this closure: the card that goes next is sent by
      // whatever `attempt` is current, which may have been rebuilt meanwhile.
      if (goAgain) void latestAttempt.current();
    }
    // `holding` is a dependency, not a value read at push time: the hole that
    // completes the card flips it false in the same render that schedules the
    // send, so the debounced attempt has to be the new one (`latestAttempt`: the
    // timer held the old one, which was still holding, and a finished card sat
    // on the phone until the next retry).
  }, [enabled, holding, gone, stageId, key, heldKey, keptKey, refusedIs, keepsTheAnswer, forget, isOurs, passedOn, against, holdsNow, holesOf, send, setAnswered, setGone, setHeld, setOnPhone, setQueued, setRefusal, setRefused, setSending, setStopped]);
  latestAttempt.current = attempt;

  const push = useCallback(
    (next: T) => {
      if (passedOn()) return;
      value.current = next;
      waits.current = true;
      lastWord.current = false;
      // THE DEVICE FIRST. Synchronous, before any await, so a request that
      // never returns cannot leave this hole existing only in memory.
      // Named before it is written: in a full store the copy stays an older page's, and the card is this page's all the same.
      const keeps = mayKeep();
      if (keeps) putBy.set(key, page.current);
      try {
        const kept = JSON.stringify(next);
        madeOver.current ??= clubNow.current;
        // A match's copy carries its own read (`QueuedMatchCard`); a plain card's is kept beside it.
        if (keeps && madeOver.current !== null && Array.isArray(next)) window.localStorage.setItem(heldKey, JSON.stringify(madeOver.current));
        else if (keeps) window.localStorage.removeItem(heldKey);
        // Whose it is, said before there is a copy to say it of. A match's copy says that itself.
        if (keeps && keptNow.current && Array.isArray(next)) window.localStorage.setItem(madeKey, JSON.stringify(keptCopy(keptNow.current, { copy: null, words: "", at: "" })));
        if (keeps) {
          window.localStorage.setItem(`${key}-lost`, kept);
          onDevice.current = kept;
        }
        setUnkept(false);
      } catch {
        // Private mode or a full store: carry on, the network may still work —
        // but "On your phone" would now be untrue past this tab, so it is said.
        setUnkept(true);
      }
      setOnPhone(next);
      if (!queued) queuedAt.current = Date.now();
      setQueued(true);
      setRefused(false);
      setStopped(false);
      // A new hole is a new decision. Whatever the last conflict was, the
      // scorer has carried on, so this card is worth another attempt.
      setHeld(false);

      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        void latestAttempt.current();
      }, debounceMs);
    },
    [debounceMs, key, heldKey, madeKey, mayKeep, passedOn, queued, setHeld, setOnPhone, setQueued, setRefused, setStopped, setUnkept],
  );
  latestPush.current = push;

  /**
   * The holding is over, and a card waited through it: it goes now. On a timer, not here and now, because a card may be handed to
   * the queue just after the drawing that shows it whole (`GroupScoring`): sent here, the one without its last hole would go.
   * `push` puts its own timer in this one's place, and a screen left in between sends what the timer holds, as any other tap.
   */
  useEffect(() => {
    if (holding || !due.current || timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      void latestAttempt.current();
    }, 0);
  }, [holding]);

  /** Retry on a schedule, and immediately when the signal comes back. */
  useEffect(() => {
    const wake = () => {
      const up = typeof navigator === "undefined" || navigator.onLine !== false;
      setOnline(up);
      if (up) void attempt();
    };
    /**
     * NAMED, so it can be removed again.
     *
     * This was `() => setOnline(false)` written inline, which cannot be passed
     * to `removeEventListener` — and the cleanup below never tried. The effect
     * re-runs on every change to `attempt`, `queued`, `sending`, `held` and
     * `holding`, which on a scoring screen is every hole, so the listeners
     * accumulated for the life of the page: eighteen holes of typing left a
     * stack of them all calling `setOnline(false)` on one `offline` event.
     *
     * Harmless in its effect — they all set the same flag to the same value —
     * and a leak either way, which is enough reason for a screen a phone sits
     * on for four hours.
     */
    const sleep = () => setOnline(false);
    window.addEventListener("online", wake);
    window.addEventListener("offline", sleep);
    /** An installed app opened again from the lock screen is the same page: nothing is drawn anew, and with the signal steady nothing else tries. */
    const shown = () => {
      if (document.visibilityState === "visible") wake();
    };
    if (forNow) document.addEventListener("visibilitychange", shown);
    const deafen = () => {
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", sleep);
      if (forNow) document.removeEventListener("visibilitychange", shown);
    };

    /**
     * NOTHING BELOW CAN CHANGE ANYTHING UNLESS A SEND IS OUTSTANDING.
     *
     * The DECISION is `shouldPoll`, beside `shouldRetry` and `syncStatus`,
     * which is where this file's rules live and the only place they can be
     * unit-tested. Read it for why: in short, the timer re-tried and
     * re-rendered every five seconds for the life of the page, and in the two
     * states a card SITS in — a whole-card round waiting for the eighteenth
     * hole, and a conflict waiting on a person — neither job applies.
     *
     * The second is the one that shows. The chooser is on screen asking which
     * card to keep, and the subtree holding it was re-rendering under the
     * scorer's finger. CLAUDE.md records `offline.spec.ts:245` as intermittent
     * on all three viewports with the signature "element is not stable …
     * element was detached from the DOM, retrying", and says the thing to look
     * at is "what re-renders the card chooser after it opens, not where the
     * nav sits". This is what.
     *
     * Every flag it reads is in the dependency array, so the timer starts
     * again the moment a send is outstanding.
     */
    if (!shouldPoll({ queued, held, holding, gone, forNow })) {
      return deafen;
    }

    const t = setInterval(() => {
      // Re-render so the "waiting" wording ages honestly even when nothing
      // else changes.
      tick((n) => n + 1);
      if (
        shouldRetry({
          queued,
          sending,
          online: typeof navigator === "undefined" || navigator.onLine !== false,
          sinceLastAttemptMs: Date.now() - lastAttempt.current,
          held,
          holding,
          gone,
          forNow,
        })
      ) {
        void attempt();
      }
    }, Math.min(RETRY_EVERY_MS, 5000));

    return () => {
      deafen();
      clearInterval(t);
    };
  }, [attempt, queued, sending, held, holding, gone, forNow, setOnline, tick]);

  /**
   * THE LAST TAP GOES WHEN THE SCREEN IS LEFT, OR THE PHONE LOCKED (13 Dec 2026). It used to wait out its 0.6 seconds on a
   * timer that was stopped with the screen: the 18th, then Board, and the club never had the 18th. Only a tap that has not
   * been tried yet: it is on the phone already, so one that fails here is found again when the card is opened, as one that
   * failed before is. There it is looked at against what the club holds by then, which nobody is here to see now.
   */
  useSaveBeforeLeaving(() => {
    // One is out: the newest goes behind it by itself (`goAgain`).
    if (inFlight.current) return;
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
    void latestAttempt.current();
  });

  // The card the queue holds, or — with nothing waiting — the server's, which is then what the phone shows.
  const phoneCells = onPhone !== null ? cells(onPhone) : onServer !== null ? cells(onServer) : [];
  // What the club holds, and where it may hold something else, that: such a hole is "On your phone", never "Sent".
  const serverCells =
    onServer !== null ? cardToSend<KeptCell>(holesOf(onPhone ?? onServer), clubHoldsNow<KeptCell>(judged(), holesOf(onServer))).read : null;
  const holes = holeSyncs({
    onPhone: phoneCells,
    onServer: serverCells,
    refused,
    stopped,
    holes: Math.max(phoneCells.length, serverCells?.length ?? 0),
  });

  const letGo: PendingCard<T>["letGo"] = (refusedFor, copy, kind) => {
    const fate = sendFate(refusedFor);
    if (fate !== "forgotten" && (fate !== "kept" || !kept)) return false;
    try {
      if (fate === "kept" && kept) keepNotTaken(window.localStorage, keptKey, keptCopy(kept, { copy, words: refusedFor.error ?? "", at: refusedFor.at ?? "", kind }));
    } catch {
      return false;
    }
    letGoOf.current = copy;
    if (fate === "kept") keptChanged();
    return true;
  };

  return {
    status: syncStatus({
      queued,
      sending,
      online,
      waitingMs: queuedAt.current ? Date.now() - queuedAt.current : 0,
      refused,
      held,
      stopped,
      holding,
      resultOut,
      unsent: unsentHoles(holes),
      refusal,
      waits: answered?.waits === true,
      unkept: unkept && queued,
      gone,
    }),
    holes,
    refusal,
    noMoreTries: stopped,
    push,
    mayKeep,
    recovered,
    recoveredOver,
    heard: holdsNow,
    notTaken,
    showNotTaken: (shown: T) => {
      // On the screen and nowhere else: `value` is what is sent, and it stays empty.
      laid.current = true;
      setOnPhone(shown);
      setStopped(true);
      setRefusal(reasonOnly(notTaken?.words ?? ""));
      setNotTaken(null);
    },
    letGo,
    letGoOrThrow: (refusedFor, copy) => {
      if (!letGo(refusedFor, copy)) throw new Error(refusedFor.error);
    },
    answered,
    landed: () => inFlight.current ?? Promise.resolve(),
    gone,
    done: () => {
      value.current = null;
      waits.current = false;
      // Nothing sent from here has a round to land in: no answer still to come is waited for, and what was sent is not remembered.
      known.current = clubHolds<KeptCell>([]);
      sends.current.answered = sends.current.out;
      setOnPhone(null);
      queuedAt.current = 0;
      setQueued(false);
      setGone(false);
      takeOff();
      try {
        forgetSentAndOrder(stageId, playerId, window.localStorage);
        window.localStorage.removeItem(goneRoundKey(stageId));
      } catch {
        /* nothing to take off a store that cannot be reached */
      }
    },
    takeUp: () => {
      setRecovered(null);
      madeOver.current = null;
    },
    clearRecovered: (open = false) => {
      setRecovered(null);
      if (!open) madeOver.current = null;
      forget();
    },
    settle: (serverHolds: T) => {
      value.current = null;
      lastWord.current = false;
      // The card on the screen is the club's from here: a kept copy that was on it is not.
      laid.current = false;
      known.current = clubHolds<KeptCell>([]);
      // Any save still out but the last is old news; the last may be the one whose answer is being taken in here.
      sends.current.answered = sends.current.out;
      setOnPhone(null);
      holdsNow(serverHolds);
      madeOver.current = null;
      queuedAt.current = 0;
      setQueued(false);
      setHeld(false);
      setRefused(false);
      setStopped(false);
      setRefusal("");
      setRecovered(null);
      forget();
    },
  };
}
