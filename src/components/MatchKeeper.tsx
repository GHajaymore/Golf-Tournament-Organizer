"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useStateHere } from "./useStateHere";
import type { ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { usePendingCard } from "./usePendingCard";
import { noSignal, NO_SIGNAL_PRESS_AGAIN, recoveredMatchCard, RECOVERED_MATCH_SUPERSEDED, refusalThrown, SEND_PATIENCE_MS } from "@/lib/domain/pending-card";
import { resultOverWords, seenAtThePress, type ResultSaved } from "@/lib/domain/result-over-holes";
import { adoptStored, heldForTheClubWords, matchWord, twoAnswers, type PairNames } from "@/lib/domain/card-write";
import {
  fitCard,
  keptAs,
  laidOver,
  madeInAt,
  matchCardSender,
  namesOnTheCopy,
  pairDrawn,
  queuedFor,
  queuedForThisDraw,
  refusalOf,
  type DrawnSides,
  type KeptAt,
  type QueuedMatchCard,
  type RefusalMarks,
} from "@/lib/domain/match-card-base";
import type { Sides } from "@/lib/domain/drawn-as-seen";
import { DrawnAgainNote, DrawThisPageAgain, OpenMatch, ToldOfACopy, type Told } from "./DrawnAgainNote";
import { CardConflict } from "./CardConflict";
import type { HoleResult } from "@/lib/domain/types";
import { countedHoles, marginRefusal, marginToHoles, matchIsOverAfter, matchStandingText, resolveMatch, storedMatchStart } from "@/lib/domain/match";
import { holesSkipped } from "@/lib/domain/next-hole";
import { holeNumber } from "@/lib/domain/hole-number";
import { Icon } from "./Icon";
import { HoleResultCard } from "./HoleResultCard";
import { firstName } from "@/lib/format";
import { matchSideLabels, sideMarks, wonBy } from "@/lib/domain/match-sides";
import type { KeptMatch } from "@/lib/services/match-card";
import { NassauNinesField } from "./NassauNinesField";
import { NO_NINES, RESULT_ONLY_NO_CARD, ninesRefusal, savedWithNinesWords, type ResultOnly } from "@/lib/domain/result-only";

/** A save's answer: its refusal in words, and the holes the row holds now (A-relative), after the save or beside a refusal. */
type Saved = { ok: boolean; error?: string; holes?: HoleResult[] } & RefusalMarks;
/** The holes as they were tapped, and what this phone had heard the club hold when they were. */
type QueuedTaps = QueuedMatchCard<HoleResult>;

export interface MatchKeeperProps {
  match: KeptMatch;
  /** The pair this page draws (`MatchCardData.sides`): every tap is kept, and sent, as theirs. */
  sides: DrawnSides;
  /** The match was given other players after it was first drawn: a copy that names no pair may be the old pair's. */
  drawnAgain: boolean;
  /** Whose phone this is and by which door; null at the desk. */
  kept: KeptAt | null;
  /** How many holes THIS ROUND is played over — see `PlayClient`'s `holes`. */
  holes?: number;
  pars?: number[];
  yards?: number[];
  strokeIndex?: number[];
  /** The club card's own stroke index for these holes, to print in place of the 1–9 ranking on a nine. */
  cardStrokeIndex?: number[];
  /** The course's number for the card's first hole — 10 on a back nine. */
  firstHole?: number;
  /** A net match's shots per hole, side A's and side B's. */
  matchShots?: { a: number[]; b: number[] } | null;
  /** The tournament takes the whole round at the end. */
  submitWhole?: boolean;
  /** The round, for keeping the holes on the phone while they are sent. */
  stageId?: string;
  roundLabel?: string;
  eventName?: string;
  /** The holder's other matches in this round, as links. */
  otherMatches?: { href: string; label: string }[];
  /** Saves the holes this phone changed against `read`, A-relative. Returns its refusal in words rather than throwing. */
  saveHoles: (matchId: string, holes: HoleResult[], read: HoleResult[], seen?: Sides, madeIn?: string) => Promise<Saved>;
  /**
   * Saves a finished match phoned in as a result ("3&2"), with the Nassau's nines where it asks them (QS2), and the match
   * as this phone had it: where the club holds anything else, nothing is written and `changed` says what is there.
   */
  saveResult: (matchId: string, winner: "A" | "B" | "H", margin: string, nines: ResultOnly | null, startedFrom: HoleResult[][], seen?: Sides, madeIn?: string) => Promise<ResultSaved>;
  /** What the "Match over" box offers next — another round's code, or the way back to Today. */
  next?: ReactNode;
  /** Under the card: who is keeping it, and how to leave. */
  footer?: ReactNode;
}

/**
 * ONE MATCH, KEPT HOLE BY HOLE: who won each hole, one at a time (2026-10-18).
 *
 * This is the card a round-code holder keeps their match on, lifted out of
 * `PlayClient` unchanged so the player app can draw the very same one. At the
 * first real cup it was praised for being simple, and Ajay asked for it in the
 * player app too: "keep it in player app … it was very simple today and I want
 * to keep it that way". One card, so the two cannot drift; each page says how
 * it saves (`saveHoles`, `saveResult`) and what comes after (`next`).
 *
 * Side A is the match's A side in draw order, whoever holds the phone
 * (`matchCardFor`), and every answer names who won the hole — "Oaks won",
 * "Sam & Alex won" — never "Us" or "Me" (`matchSideLabels`). The card
 * never turns round, so what is tapped is what is stored: no flip on the way
 * in or out.
 */
export function MatchKeeper(props: MatchKeeperProps) {
  // And of ONE PAIR: the final drawn again keeps its id, and is another match (n13).
  return <TapCard key={`${props.match.id}:${props.sides.ids.join(":")}`} {...props} />;
}

/**
 * ONE MATCH'S CARD AND NO OTHER'S (H9 F2 and F3, 13 Dec 2026). Everything below is state: the holes, the result being
 * typed, what this phone has sent. The page draws another match in the same place (staff press the next one; a player's
 * page is drawn again by his own save) and React then keeps all of it, so match 1's holes stood under match 2's names
 * and the next tap was stored on match 2. Keyed by the match HERE, so no page can forget.
 */
function TapCard(props: MatchKeeperProps) {
  const m = props.match;
  const fid = useId();
  // The round's own answer first. The card's length is a fallback for a caller
  // that has not been taught to send one, and 18 the last resort — but neither
  // of those is what decides how many holes a round is.
  const holeCount = props.holes || props.pars?.length || m.holes.length || 18;

  /**
   * A MATCH THAT CAME IN AS A FINAL RESULT HAS NO CARD (QS2). Its stored holes
   * are the result written out — sixteen halves and two wins for "2 UP" — so
   * the hole-by-hole card starts BLANK and says so, rather than drawing holes
   * nobody played for a scorer to tap on from. The form opens on the result.
   * Written out from the 1st, so it is read from the 1st whatever tee they went off.
   */
  const phoned = m.resultOnly ?? null;
  const stored = phoned ? resolveMatch(m.holes ?? [], 1) : null;
  /**
   * BUT THE RESULT IS STILL READ BACK. A Final result is a full and proper
   * result of the match (Rule 3.2a), so the card opened again says it is
   * over, in golf's words ("Match over: Wren 3&2"), where the player lands —
   * on the result form. Blanking the card took that line away with the holes:
   * a player who reopened their phoned-in match was shown the form again with
   * nothing to say it had been recorded (round-code-certify-and-result.spec).
   * Asked of the match as the SERVER holds it, each render, so a save that
   * lands is read back as soon as the page has it.
   */
  const storedCard = Array.from({ length: m.holes?.length || holeCount }, (_, i) => m.holes?.[i] ?? null);
  const phonedOver = phoned !== null && matchIsOverAfter(storedCard, storedCard.length, 1);

  // The match as the server held it when this card was drawn: every hole on it is "Sent".
  const [drawn] = useState<HoleResult[]>(() => fitCard<HoleResult>(m.holes, holeCount));
  /**
   * THE HOLES ON THE SCREEN AND WHAT THEY WERE READ FROM ARE ONE STATE (C2, 12 Dec 2026), as `MatchStrokeKeeper`'s are.
   * Anybody in the match may tap it, so two phones hold it at once. This sent every hole it had, and its blanks wiped what
   * the other phone had tapped since. `base` is the match as the club last said it held it: a save names it, so only the
   * holes changed here are written, and the answer brings the other phone's holes onto this screen.
   * Over a Final result the cells are blank and the base is the result written out, so the first tap replaces all of it.
   */
  const [screen, setScreen] = useStateHere<{ cells: HoleResult[]; base: HoleResult[] }>(() => ({ cells: phoned ? fitCard<HoleResult>([], holeCount) : drawn, base: drawn }));
  const holes = screen.cells;
  // Where the holes on the screen are read from: the hole this group went off, as every board reads the saved match.
  const readFrom = storedMatchStart(holes, m.startHole ?? 1);
  /** The screen as of this instant: two taps in one render, and a refusal between a tap and its render, both read it. */
  const now = useRef(screen);
  now.current = screen;
  const take = (next: { cells: HoleResult[]; base: HoleResult[] }) => {
    now.current = next;
    setScreen(next);
  };
  /** The match as the club holds it, where another phone gave a hole tapped here a different result: the person is asked. */
  const [theirs, setTheirs] = useStateHere<HoleResult[] | null>(null);
  // One sender for the life of the card: it remembers what the club last answered and which holes are its own.
  const [sender, setSender] = useState(() => matchCardSender<HoleResult>(drawn, holeCount));
  const [error, setError] = useState("");
  /** The match as it is now, where a save was refused because this page draws the pair before: the press that opens it. */
  const [openNow, setOpenNow] = useStateHere<string | null>(null);
  /** A copy made for another pair is on its way to the club. This card takes no tap until the club answers: it would write over that copy. */
  const [forAnotherPair, setForAnotherPair] = useStateHere<{ names: PairNames | null } | null>(null);
  /** What the club said of a copy that was not this card's. It stays, above a card that is open again. */
  const [told, setTold] = useStateHere<Told | null>(null);
  /** The club TOOK that copy: the match holds that pair again, and this page is the old one. */
  const [pageIsOld, setPageIsOld] = useStateHere(false);
  const [pending, startTransition] = useTransition();
  /** A Final result is on its way: it replaces the holes, so none goes after it. They are on the phone if it is refused. */
  const [resultOut, setResultOut] = useState(false);
  // Two ways a finished match arrives: tapped hole by hole as it was played,
  // or phoned in from the green as "3&2". Both write the same record.
  const [entryMode, setEntryMode] = useState<"holes" | "result">(phoned ? "result" : "holes");
  const [resultWinner, setResultWinner] = useState<"A" | "H" | "B">(stored?.winner ?? "A");
  // The Final result's own "saved", apart from the hole-by-hole one: sharing it
  // read "Saved" on a result nobody had sent.
  const [resultSaved, setResultSaved] = useState(false);
  const [resultMargin, setResultMargin] = useState(stored && stored.resultText !== "AS" ? stored.resultText : "");
  // Who won each nine, where a Nassau reads this match: nothing chosen to
  // start, or what was given last time ("Add the nines" opens here).
  const [nines, setNines] = useState<ResultOnly>(phoned ?? NO_NINES);
  const [savedNote, setSavedNote] = useState("");

  /**
   * "SAVES AS YOU GO" (2026-09-19): each change is written to the phone FIRST,
   * then sent a moment later, retried when signal returns, and a refusal is
   * reported as a refusal rather than retried for ever — the queue the
   * signed-in stroke card uses too. Keyed by the match, so a phone keeping two
   * matches never mixes their copies.
   */
  const page = { sides: props.sides, drawnAgain: props.drawnAgain };
  /** Whose phone this is and what the match is called, for every copy kept on it. */
  const whose = keptAs(props.kept, { matchId: m.id, kind: "holes", holder: null, firstHole: props.firstHole ?? 1 });
  /** Every tap leaves this card saying whose it is, and where it was made. */
  const queued = (cells: HoleResult[], read: HoleResult[]): QueuedTaps => queuedFor<HoleResult>({ strokes: cells, read }, props.sides, whose);
  const matchQueue = usePendingCard<QueuedTaps>({
    stageId: props.stageId ?? "play",
    // "match-a:", not the "match:" the card used while it turned round for a
    // holder on side B: a copy left on a phone under the old key holds that
    // holder's side first, and sending it now would give every hole on it to
    // the other side. Under a new key it is simply never picked up.
    playerId: `match-a:${m.id}`,
    drawnFrom: { strokes: screen.cells, read: drawn },
    cells: (v) => fitCard<HoleResult>(v.strokes, holeCount),
    enabled: true,
    kept: whose,
    // Held until the MATCH is decided, not until every cell is filled: a match
    // won 5&4 is over with four holes nobody plays (Rule 3.2a(3)). Asked of the
    // round's length, since a short list would read as fewer holes left.
    // A copy for another pair is not this match's to hold back.
    holding: resultOut || (!forAnotherPair && !!props.submitWhole && !matchIsOverAfter(holes, holeCount, readFrom)),
    send: async (value) => {
      const elsewhere = !queuedForThisDraw(value, page);
      // What was tapped is what is stored: the card and the row are both A-relative.
      const res = await sender({
        matchId: m.id,
        value,
        // The pair, and where it was made, are the COPY's own (`QueuedMatchCard`), never this page's.
        save: async (id, cells, read, seen, madeIn) => {
          const answer = await (madeIn ? props.saveHoles(id, cells, read, seen, madeIn) : seen ? props.saveHoles(id, cells, read, seen) : props.saveHoles(id, cells, read));
          return answer.ok ? { ok: true, card: answer.holes } : { ...refusalOf(answer, "Couldn't save."), theirs: answer.holes };
        },
      });
      if (elsewhere) {
        // Nothing of it goes on this card, whatever the answer. A refusal that was the last word lets this card open.
        if (!res.ok && !heardTheLastOf(value, res)) throw new Error(res.error);
        setForAnotherPair(null);
        if (res.ok) setPageIsOld(true);
        const { base } = now.current;
        return { serverHolds: { strokes: base, read: base }, theirsWins: true };
      }
      if (!res.ok) setOpenNow(res.open ?? null);
      if (!res.ok && res.theirs) {
        const { cells, base } = now.current;
        if (twoAnswers<HoleResult>({ shown: cells, base, stored: res.theirs })) setTheirs(res.theirs);
        // Tapped to agree while it was out: there is nothing to ask, and the rest goes on from the match as it stands.
        else goOn(adoptStored<HoleResult>(cells, base, res.theirs), res.theirs);
        return "held";
      }
      if (!res.ok) throw refusalThrown(res);
      setTheirs(null);
      // READ BACK: the match as the row now holds it, another phone's holes with it.
      take({ cells: res.adopt(now.current.cells), base: res.serverHolds ?? now.current.base });
      return res.serverHolds ? { serverHolds: { strokes: res.serverHolds, read: res.serverHolds }, theirsWins: res.theirsWins } : "sent";
    },
  });
  /**
   * HOLES LEFT ON THE PHONE LAST TIME ARE TAKEN BACK UP AND SENT — when they
   * are holes the server does not have. A copy is also left when a save
   * LANDED and its answer did not (the page was left, the signal went), and by
   * the time this card is drawn again the committee may have corrected the
   * match: sending that copy whole put their 5&4 back to the phone's one hole
   * (2026-11-09, `stale-match-save.spec.ts`). So it is compared with the card
   * as drawn first (`recoveredMatchCard`): sent only when it adds holes and
   * changes none the server has; forgotten when the server already has all of
   * it; forgotten and SAID when the two disagree.
   *
   * That is a copy from a page before 12 Dec 2026, which does not say what it had read. One that does is put together with
   * the club's match hole by hole: forgotten when every hole tapped here is already there, and sent with its own read when
   * not, so a hole both phones gave a result is asked about and no tap is dropped for another hole's sake.
   */
  const { recovered, clearRecovered, push } = matchQueue;
  useEffect(() => {
    if (!recovered) return;
    clearRecovered();
    /**
     * FIRST, WHOSE IT IS (n13). A copy for a pair the match no longer holds is sent to the club as it was made, with its own
     * pair or none, and is never laid on this card: Ann's hole against Bea is Cat's hole on Cat v Ann.
     */
    if (!queuedForThisDraw(recovered, page)) {
      const copy: QueuedTaps = Array.isArray(recovered)
        ? { strokes: fitCard<HoleResult>(recovered as unknown as HoleResult[], holeCount), read: fitCard<HoleResult>([], holeCount) }
        : recovered;
      setForAnotherPair({ names: namesOnTheCopy(copy) });
      push(copy);
      return;
    }
    if (Array.isArray(recovered)) {
      const old = recovered as unknown as HoleResult[];
      const fate = recoveredMatchCard(old, drawn, holeCount, []);
      if (fate === "send") goOn(fitCard<HoleResult>(old, holeCount), drawn);
      else if (fate === "conflict") setError(RECOVERED_MATCH_SUPERSEDED);
      return;
    }
    const base = fitCard<HoleResult>(recovered.read, holeCount);
    // Holes tapped before the match came in as a final result: they are not added to one (`writeTappedHoles`).
    if (phoned && drawn.some((h, i) => h !== base[i])) {
      setError(RECOVERED_MATCH_SUPERSEDED);
      return;
    }
    const laid = laidOver<HoleResult>(recovered, drawn, holeCount);
    if (laid) goOn(laid.cells, laid.base);
    // `goOn` reads nothing of this render but `push`, which is named.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recovered, clearRecovered, push, drawn, holeCount]);

  /**
   * A CARD THE CLUB REFUSED FOR GOOD, STILL KEPT ON THIS PHONE. Shown, never sent: laid on the card where it was made for
   * this draw, its holes marked "Not saved" under the club's sentence, so the next tap goes on from it; and only the
   * sentence where it was for another.
   */
  const { notTaken, showNotTaken } = matchQueue;
  useEffect(() => {
    if (!notTaken) return;
    if (!queuedForThisDraw(notTaken.copy, page)) {
      setTold({ words: notTaken.words });
      return;
    }
    // A final result is in: no hole is added to one.
    const laid = phoned ? null : laidOver<HoleResult>(notTaken.copy, drawn, holeCount);
    if (!laid) return;
    take(laid);
    showNotTaken(queued(laid.cells, laid.base));
    // Read once, as the card opens. Whose page this is cannot change under a mounted card (`key`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notTaken]);

  /** The club's last word on a copy for another pair: said, and off the queue. False: it is still to be sent. */
  function heardTheLastOf(copy: QueuedTaps, res: { error: string } & RefusalMarks): boolean {
    if (!matchQueue.letGo(res, copy)) return false;
    setTold({ words: res.error, open: res.open });
    return true;
  }

  /** The holes to go on with, and what they have read: on the screen and in the queue in one breath. */
  function goOn(cells: HoleResult[], read: HoleResult[]) {
    setTheirs(null);
    take({ cells, base: read });
    push(queued(cells, read));
  }
  const question = theirs && twoAnswers<HoleResult>({ shown: holes, base: screen.base, stored: theirs });

  const filled = holes.filter((h) => h !== null).length;

  const setHole = (i: number, value: HoleResult) => {
    if (forAnotherPair) return;
    setOpenNow(null);
    const { cells, base } = now.current;
    const next = [...cells];
    next[i] = next[i] === value ? null : value;
    take({ cells: next, base });
    // Onto the phone now, to the server a moment later — see matchQueue. The read goes with the holes.
    matchQueue.push(queued(next, base));
  };

  // Try again THROUGH THE QUEUE, so it is kept, sent, read back and marked like any tap.
  const save = () => {
    if (forAnotherPair) return;
    setError("");
    matchQueue.push(queued(now.current.cells, now.current.base));
  };

  // The nines are asked where a Nassau reads this match, and never of a halve:
  // a halved match's two nines net to nothing whichever way they went.
  const asksNines = !!m.asksNines && resultWinner !== "H";

  // Names, never "us" and "them": see the note where the answers are drawn.
  const [sideA, sideB] = matchSideLabels(m);
  /** The result as typed, written out as the club stores it; and a match's standing in golf's words. */
  const typed = () => fitCard<HoleResult>(marginToHoles(resultWinner, resultMargin, holeCount), holeCount);
  const standing = (match: HoleResult[], result: boolean) => matchStandingText(resolveMatch(match, result ? 1 : storedMatchStart(match, m.startHole ?? 1)), sideA, sideB);

  /** Holes entered somewhere else come onto the card, with any of this phone's own the club has not got. */
  const takeInTheirs = (held: HoleResult[]) => {
    const { cells, base } = now.current;
    if (twoAnswers<HoleResult>({ shown: cells, base, stored: held })) return setTheirs(held);
    const next = adoptStored<HoleResult>(cells, base, held);
    if (next.some((h, i) => h !== held[i])) return goOn(next, held);
    take({ cells: next, base: held });
    matchQueue.settle({ strokes: held, read: held });
  };

  const saveResult = () => {
    if (forAnotherPair) return;
    setError("");
    setOpenNow(null);
    // A RESULT REPLACES THE CARD. Typed over holes already tapped, it used to
    // overwrite them without a word (the cup's UI review, 2026-10-17).
    const tapped = holes.filter((h) => h !== null).length;
    if (tapped > 0 && !window.confirm(`This replaces the ${tapped} hole${tapped === 1 ? "" : "s"} already entered with the result. Save it?`)) {
      return;
    }
    const pressed = now.current;
    setResultOut(true);
    startTransition(async () => {
      try {
        // A hole still on its way goes first, so the club's match is the one this person was looking at.
        await Promise.race([matchQueue.landed(), new Promise((r) => setTimeout(r, SEND_PATIENCE_MS))]);
        let seen = seenAtThePress(pressed, now.current.base);
        for (;;) {
          // A-relative like everything stored, and the answers are A, Halved, B as drawn.
          const res = await props.saveResult(m.id, resultWinner, resultMargin, asksNines ? nines : null, [seen], pairDrawn(props.sides), madeInAt(props.kept));
          if (res.ok) break;
          if (!res.changed) {
            // Pressed beside the queue, so what the queue would have kept is kept here.
            const pressedCopy = { winner: resultWinner, margin: resultWinner === "H" ? "" : resultMargin, nines: asksNines ? nines : null };
            matchQueue.letGo(res, { ...pressedCopy, seen: pairDrawn(props.sides), names: props.sides.names, madeIn: madeInAt(props.kept) }, "result");
            setOpenNow(res.open ?? null);
            setError(res.error ?? "Couldn't save.");
            return;
          }
          const words = resultOverWords(res.changed, standing(res.changed.holes, res.changed.result), standing(typed(), true));
          if (!window.confirm(words.ask)) {
            if (!res.changed.result) takeInTheirs(res.changed.holes);
            setError(words.kept);
            return;
          }
          seen = res.changed.holes;
        }
      } catch (e) {
        unstable_rethrow(e);
        setError(noSignal(e) ? NO_SIGNAL_PRESS_AGAIN : "Couldn't save the result. It is still on this screen. Press Save result again.");
        return;
      } finally {
        setResultOut(false);
      }
      setResultSaved(true);
      // The club now holds a result and no card: a hole tapped next starts a card of its own, having read that result.
      const written = typed();
      take({ cells: fitCard<HoleResult>([], holeCount), base: written });
      // The holes it replaced, with any not sent yet: none of them goes after it.
      matchQueue.settle({ strokes: fitCard<HoleResult>([], holeCount), read: written });
      setSender(() => matchCardSender<HoleResult>(written, holeCount));
      // What the Nassau now holds, in the words its line uses (QS2).
      setSavedNote(asksNines ? savedWithNinesWords(nines) : "");
    });
  };

  // Why this result cannot be sent as it stands — the rule the server asks too.
  // "I won" with this box empty used to be stored as a halved match.
  const resultRefusal = marginRefusal(resultWinner, resultMargin, holeCount);

  // Counted up to the closeout only: a hole tapped after the match was decided
  // does not count, and the tally said it did (the cup's UI review).
  const counted = countedHoles(holes, readFrom);
  const aHoles = counted.filter((h) => h === "A").length;
  const bHoles = counted.filter((h) => h === "B").length;
  const halved = counted.filter((h) => h === "H").length;

  /**
   * EVERY ANSWER NAMES WHO WON THE HOLE (2026-10-18). They said "Us" and
   * "Them" on a four-ball, "Me" and the opponent's name in a single — words
   * that mean whoever's name was tapped on the list, and a scorer who taps
   * the wrong name gets a card from the other side. At the first real cup a
   * scorer did exactly that: tapped an opponent's name, then tapped "Us"
   * for his own pair's holes, and the four-ball was recorded the wrong way
   * round, every hole, on a card that looked right to him. The board showed
   * all five four-balls reversed.
   *
   * So the answers carry names, and so do the line saying how the match stands
   * and the tally. Names alone were not enough: the card still turned round to
   * face whichever name was tapped, and a scorer pressed the PLACE their own
   * side's button had been (2026-11-04). Now it never turns, and a cup's
   * answers are its teams — "Oaks won · Halved · Pines won" (`matchSideLabels`).
   */
  const marks = sideMarks(sideA, sideB);
  // Three results that cannot all be true are refused where the press is.
  const ninesProblem = asksNines ? ninesRefusal(resultWinner, nines, { a: sideA, b: sideB }) : null;
  const openIt = openNow && <OpenMatch name={openNow} />;

  return (
    <>
      <div style={{ marginBottom: 14 }}>
        <div className="page-kicker">{props.roundLabel} · {props.eventName}</div>
        <h1 style={{ fontSize: 22, margin: "5px 0 0", fontFamily: "var(--font-heading)" }}>
          {m.aName} <span className="text-muted" style={{ fontSize: 15 }}>vs</span> {m.bName}
        </h1>
        {/* THE OTHER MATCHES THIS HOLDER HAS IN THE ROUND — a round robin
            has several, and only one was ever reachable. */}
        {props.otherMatches && props.otherMatches.length > 0 && (
          <nav aria-label="Your other matches" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
            <span className="text-muted" style={{ fontSize: 13, alignSelf: "center" }}>
              Your other matches:
            </span>
            {props.otherMatches.map((o) => (
              <a key={o.href} href={o.href} className="btn btn-name btn-secondary" style={{ fontSize: 13, minHeight: 48 }}>
                {o.label}
              </a>
            ))}
          </nav>
        )}
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          Tap who won each hole. {props.submitWhole
            ? "Your organizer wants the full round submitted at the end."
            : "Saves as you go."}
        </p>
      </div>

      {forAnotherPair && (
        <DrawnAgainNote spoken lines={[heldForTheClubWords({ kind: "holes", was: forAnotherPair.names, word: props.kept?.matchWord ?? matchWord("other") })]} />
      )}
      {told && <ToldOfACopy told={told} page={props.sides} />}
      {pageIsOld && <DrawThisPageAgain />}

      <div className="seg" style={{ marginBottom: 10 }}>
        <label className="seg-opt">
          <input type="radio" name="playmode" checked={entryMode === "holes"} onChange={() => setEntryMode("holes")} />
          Hole by hole
        </label>
        <label className="seg-opt">
          <input type="radio" name="playmode" checked={entryMode === "result"} onChange={() => setEntryMode("result")} />
          Final result
        </label>
      </div>

      {entryMode === "result" && phonedOver && (
        <div className="card elev-sm" style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
          <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            Match over: {matchStandingText(resolveMatch(storedCard, 1), sideA, sideB)}. Nothing more to enter.
          </p>
          {props.next}
        </div>
      )}

      {entryMode === "result" && (
        <div className="card elev-sm" style={{ gap: 12 }}>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
            The finished match, straight from the green. This replaces anything tapped hole by hole.
          </p>
          <div className="seg" style={{ width: "100%" }}>
            {(["A", "H", "B"] as const).map((w) => (
              <label key={w} className="seg-opt" style={{ flex: 1, justifyContent: "center" }}>
                <input type="radio" name="playwinner" checked={resultWinner === w} onChange={() => setResultWinner(w)} />
                {w === "A" ? wonBy(sideA) : w === "H" ? "Halved" : wonBy(sideB)}
              </label>
            ))}
          </div>
          {resultWinner !== "H" && (
            <div className="field">
              <label htmlFor={`${fid}-margin`}>By how much</label>
              <input
                id={`${fid}-margin`}
                className="input"
                value={resultMargin}
                onChange={(e) => setResultMargin(e.target.value)}
                placeholder={'e.g. "3&2", "2 UP", "1 UP"'}
                inputMode="text"
              />
            </div>
          )}
          {resultRefusal && (
            <p
              className={resultMargin.trim() ? undefined : "text-muted"}
              style={{ fontSize: 13, margin: 0, color: resultMargin.trim() ? "var(--color-danger)" : undefined }}
            >
              {resultRefusal}
            </p>
          )}
          {asksNines && (
            <NassauNinesField
              aLabel={sideA}
              bLabel={sideB}
              value={nines}
              onChange={(next) => {
                setNines(next);
                setResultSaved(false);
                setSavedNote("");
              }}
              problem={ninesProblem}
            />
          )}
          <button type="button" className="btn btn-primary" disabled={pending || !!forAnotherPair || !!resultRefusal || !!ninesProblem} onClick={saveResult}>
            {pending ? "Saving…" : resultSaved ? "Result saved" : "Save result"}
          </button>
          {resultSaved && savedNote && (
            <p role="status" style={{ fontSize: 13, margin: 0 }}>
              {savedNote}
            </p>
          )}
          {error && (
            <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
              <Icon name="warning-circle" /> {error}
            </p>
          )}
          {openIt}
        </div>
      )}

      {entryMode === "holes" && (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {question && theirs && (
          <CardConflict
            kind="tapped"
            won={{ A: wonBy(sideA), H: "Halved", B: wonBy(sideB) }}
            mine={question.mine}
            theirs={question.theirs}
            pars={props.pars ?? []}
            firstHole={props.firstHole ?? 1}
            onKeepMine={() => goOn(question.mine, theirs)}
            onTakeTheirs={() => goOn(question.theirs, theirs)}
          />
        )}
        <div style={{ display: "flex", gap: 14, fontSize: 13 }}>
          <span>{sideA} <b>{aHoles}</b></span>
          <span>Halved <b>{halved}</b></span>
          <span>{sideB} <b>{bHoles}</b></span>
          <span className="text-muted" style={{ marginLeft: "auto" }}>{filled}/{holeCount} holes</span>
        </div>
        {/* WHERE THE MATCH STANDS, in golf's words, and that it is OVER when
            it is (found in the 2026-10-16 rehearsal: a match won 2&1 still
            offered the 18th with nothing to say it was done). Holes tapped
            after the closeout do not count — `resolveMatch` stops at it — so
            the card stays open for correcting an earlier hole. */}
        {(() => {
          const padded = Array.from({ length: holeCount }, (_, i) => holes[i] ?? null);
          const r = resolveMatch(padded, readFrom);
          // A Final result is not a card: said, rather than drawn as holes (QS2).
          if (r.played === 0 && phoned) {
            return (
              <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                {RESULT_ONLY_NO_CARD} Tap who won each hole to enter the card instead.
              </p>
            );
          }
          if (r.played === 0) return null;
          const text = matchStandingText(r, sideA, sideB);
          // A hole left EMPTY behind ones that have results — a second tap on
          // an answer clears it — is said, so a standing that counts it as
          // still to play is not read as the match (the cup's UI review).
          // Behind in the order they PLAY: off the 10th, the 1st is still to come after the 18th.
          const gaps = holesSkipped(padded, readFrom).map((h) => holeNumber(h - 1, props.firstHole ?? 1));
          if (gaps.length > 0) {
            return (
              <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                <Icon name="warning-circle" /> No result yet on hole{gaps.length > 1 ? "s" : ""} {gaps.join(", ")}. Tap who won {gaps.length > 1 ? "them" : "it"}.
              </p>
            );
          }
          // The next step is said where the player is looking.
          return r.complete ? (
            <div className="card elev-sm" style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8 }}>
              <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
                Match over: {text}. Nothing more to enter.
              </p>
              {props.next}
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{text}</p>
          );
        })()}

        {/* ONE HOLE AT A TIME (2026-10-07). This was eighteen tiles of three
            13px buttons about 28px tall under the thumb of somebody walking
            off a green. Side A first, as drawn, whoever holds the phone. */}
        <HoleResultCard
          holes={Array.from({ length: holeCount }, (_, i) => holes[i] ?? null)}
          aName={m.aName}
          bName={m.bName}
          aLabel={wonBy(sideA)}
          bLabel={wonBy(sideB)}
          pars={props.pars ?? []}
          yards={props.yards ?? []}
          strokeIndex={props.strokeIndex ?? []}
          shownStrokeIndex={props.cardStrokeIndex}
          firstHole={props.firstHole ?? 1}
          startHole={m.startHole ?? 1}
          shotsOn={props.matchShots ? (h) => ({ a: props.matchShots?.a[h] ?? 0, b: props.matchShots?.b[h] ?? 0 }) : undefined}
          marks={marks}
          // Where each hole's result is — on this phone, sent, or not sent — from the queue itself.
          // While a copy for another pair is on its way the queue holds THAT card, and none of it is this one's.
          sync={matchQueue.holes}
          {...(forAnotherPair ? { sync: undefined } : {})}
          refusal={matchQueue.refusal}
          readOnly={!!forAnotherPair}
          noteFor={
            m.sideShots
              ? (h) => {
                  const four = m.sideShots ?? [];
                  // First names, unless two of the four share one.
                  const firsts = four.map((p) => firstName(p.name) || p.name);
                  const called = (i: number) => (firsts.filter((f) => f === firsts[i]).length > 1 ? four[i].name : firsts[i]);
                  const getting = four
                    .map((p, i) => ({ p, i }))
                    .filter(({ p }) => (p.perHole[h] ?? 0) > 0)
                    .map(({ p, i }) => `${called(i)}${(p.perHole[h] ?? 0) > 1 ? ` (${p.perHole[h]})` : ""}`);
                  return getting.length ? `Shots here: ${getting.join(", ")}` : "No shots on this hole";
                }
              : undefined
          }
          onPick={(i, v) => setHole(i, v)}
        />

        {error && (
          <p style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}

        {/* Where the holes are — saved as they are tapped, so there is no
            button to forget. Only a refusal offers one, to try by hand. */}
        <p role="status" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
          {matchQueue.status.label}
        </p>
        {openIt}
        {/* Counted out of the ROUND's holes — render.test pins nine for a nine. */}
        {props.submitWhole && !matchIsOverAfter(holes, holeCount, readFrom) && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            Fill in each hole until the match is decided, up to all {holeCount}. The card goes in when it is.
          </p>
        )}
        {matchQueue.status.tone === "warn" && !forAnotherPair && !openNow && !matchQueue.noMoreTries && (
          <button type="button" className="btn btn-secondary btn-block" disabled={pending} onClick={save}>
            Try saving again
          </button>
        )}
      </div>
      )}

      {props.footer}
    </>
  );
}
