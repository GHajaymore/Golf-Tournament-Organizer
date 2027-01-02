"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { useStateHere } from "./useStateHere";
import type { ReactNode } from "react";
import { unstable_rethrow } from "next/navigation";
import { usePendingCard } from "./usePendingCard";
import { bringIntoView } from "@/lib/bring-into-view";
import { MAX_STARTING_CARDS, noSignal, NO_SIGNAL_PRESS_AGAIN, recoveredMatchCard, RECOVERED_MATCH_SUPERSEDED, refusalThrown, RESULT_SAVED_NOT_THE_HOLE, SEND_PATIENCE_MS, withChanged } from "@/lib/domain/pending-card";
import { ordered, type OrderAnswer, type SaveFrom } from "@/lib/domain/save-order";
import { holesNamed, holeNumber } from "@/lib/domain/hole-number";
import { doing, refusedOnPurpose, TRY_SAVING_AGAIN } from "@/lib/domain/score-refusal";
import { RESULT_TAKEN_OFF, resultOverWords, seenAtThePress, type ResultSaved } from "@/lib/domain/result-over-holes";
import { adoptStored, askedAbout, differsOnlyWhereUntouched, heldForTheClubWords, matchWord, twoAnswers, type PairNames } from "@/lib/domain/card-write";
import { ChangedHole, statusWithChanged } from "./ChangedHole";
import { useSaidOver } from "./useSaidOver";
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
  sendAsMade,
  type DrawnSides,
  type KeptAt,
  type QueuedMatchCard,
  type RefusalMarks,
} from "@/lib/domain/match-card-base";
import { concessionLineHolds } from "@/lib/domain/concession-kept";
import type { Sides } from "@/lib/domain/drawn-as-seen";
import { DrawnAgainNote, DrawThisPageAgain, OpenMatch, ToldOfACopy, type Told } from "./DrawnAgainNote";
import { CardConflict } from "./CardConflict";
import type { HoleResult } from "@/lib/domain/types";
import { countedHoles, marginRefusal, marginToHoles, matchIsOverAfter, matchStandingText, resolveMatch, storedMatchStart } from "@/lib/domain/match";
import { holesSkipped } from "@/lib/domain/next-hole";
import { Icon } from "./Icon";
import { ConcessionBeneath } from "./ConcessionBeneath";
import { HoleResultCard } from "./HoleResultCard";
import { keepsItsRoom } from "@/lib/keeps-its-room";
import { firstName } from "@/lib/format";
import { matchSideLabels, sideMarks, wonBy } from "@/lib/domain/match-sides";
import type { KeptMatch } from "@/lib/services/match-card";
import { NassauNinesField } from "./NassauNinesField";
import { NO_NINES, RESULT_ONLY_NO_CARD, ninesRefusal, ninesStoodWords, savedWithNinesWords, type ResultOnly } from "@/lib/domain/result-only";
import { isResultWrittenOut, typedResultOf, type TypedResult } from "@/lib/domain/typed-result";

/**
 * A save's answer: its refusal in words with its marks (`mayHold`: the club may hold the holes all the same, `notTaken`), and the
 * holes the row holds now (A-relative), after the save or beside a refusal. `replaced`: refused, because the Final result this
 * phone read is gone.
 */
type Saved = { ok: boolean; error?: string; holes?: HoleResult[]; replaced?: HoleResult[] } & OrderAnswer & RefusalMarks;
/** The holes as they were tapped, and what this phone had heard the club hold when they were. `over`: that was a Final result, so the card was blank. */
type QueuedTaps = QueuedMatchCard<HoleResult> & { over?: boolean };
const NINES = ["front", "back"] as const;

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
  saveHoles: (matchId: string, holes: HoleResult[], read: HoleResult[], seen?: Sides, madeIn?: string, from?: SaveFrom) => Promise<Saved>;
  /**
   * Saves a finished match phoned in as a result ("3&2"), with the Nassau's nines where it asks them (QS2), and the match
   * as this phone had it: where the club holds anything else, nothing is written and `changed` says what is there. `concession`:
   * whose the page drew when a person pressed Save result (`KeptMatch.concession`), and "" for whatever the phone sends by itself.
   * `unpressed`: this card puts the result back by itself, and nobody pressed it, so a match cleared since stays cleared.
   */
  saveResult: (matchId: string, winner: "A" | "B" | "H", margin: string, nines: ResultOnly | null, startedFrom: HoleResult[][], seen?: Sides, madeIn?: string, concession?: string, unpressed?: boolean, from?: SaveFrom) => Promise<ResultSaved>;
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
  /**
   * CONCEDED, OR A PAIR THAT DID NOT TURN UP (24 Dec 2026). The match is over, whatever the holes say, so that is what the card says
   * and nothing else about how it stands. It showed the holes and no word of it, after a refusal that told the player to reload and see it.
   */
  const conceded = m.concededBy ?? null;
  const [gave, won] = conceded?.side === "B" ? [m.bName, m.aName] : [m.aName, m.bName];
  // Names, never "us" and "them": see the note where the answers are drawn.
  const [sideA, sideB] = matchSideLabels(m);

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
  const [asked, setAsked] = useStateHere<{ theirs: HoleResult[]; /** By index, as the club named them. */ disputed?: number[] } | null>(null);
  // One sender for the life of the card: it remembers what the club last answered, which holes are its own and the order of its presses.
  const [sender] = useState(() => matchCardSender<HoleResult>(drawn, holeCount, { writeNo: m.writeNo }));
  // After every drawing of this screen: what came in is there to be read from now.
  useLayoutEffect(() => sender.onScreen());
  /** Holes whose tap here is an older one than what the club holds: said until that hole is tapped again. */
  const said = useSaidOver(holes);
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
  /** A hole was tapped since the result was pressed: nobody was asked about replacing that one, so it is never dropped unsaid. */
  const tappedSinceResult = useRef(false);
  /** This card is still on the screen: an answer may come back to one that has been left. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  // Two ways a finished match arrives: tapped hole by hole as it was played,
  // or phoned in from the green as "3&2". Both write the same record.
  const [entryMode, setEntryMode] = useState<"holes" | "result">(phoned ? "result" : "holes");
  /** Who conceded is said beside the score, by the line that says what the scores make of it. */
  const saidBeside = entryMode === "holes" && !!m.concededLine && concessionLineHolds(m, holes);
  const [resultWinner, setResultWinner] = useState<"A" | "H" | "B">(stored?.winner ?? "A");
  // The Final result's own "saved", apart from the hole-by-hole one: sharing it
  // read "Saved" on a result nobody had sent.
  const [resultSaved, setResultSaved] = useStateHere(false);
  const [resultMargin, setResultMargin] = useState(stored && stored.resultText !== "AS" ? stored.resultText : "");
  // Who won each nine, where a Nassau reads this match: nothing chosen to
  // start, or what was given last time ("Add the nines" opens here).
  const [nines, setNines] = useStateHere<ResultOnly>(phoned ?? NO_NINES);
  const [savedNote, setSavedNote] = useStateHere("");
  /** The form as it is now: an answer that comes back finds what has been chosen on it since its send left. */
  const form = useRef({ winner: resultWinner, margin: resultMargin, nines });
  form.current = { winner: resultWinner, margin: resultMargin, nines };
  /** A person's own presses of Save result, and those the club has taken: an older send's answer never speaks over one. */
  const presses = useRef({ made: 0, saved: 0 });
  /**
   * The club holds no result, and this card was showing one: the button said "Result saved" of it, and is to be pressed again.
   * Said, unless she has pressed it since that send left: then her own answer is the one that says how it went.
   */
  const resultIsOff = (madeThen: number, words: string) => {
    setResultSaved(false);
    setSavedNote("");
    if (presses.current.made === madeThen) setError(words);
  };

  /**
   * THE FINAL RESULT THE HOLES ARE TAPPED OVER, AND EVERY CARD SENT OVER IT (19 Dec 2026). The card is blank over a result.
   * So a hole tapped and taken off again left a blank card, and it was sent as one: the club's "3&2" became no match at all.
   * With no hole left on it the result stands, and goes again AS the result: the club may hold the hole, where its answer was lost.
   */
  const [openedOn] = useState(() => {
    const result = typedResultOf(drawn, phoned);
    return result && { card: drawn, result };
  });
  const under = useRef<{ card: HoleResult[]; result: TypedResult } | null>(openedOn);
  const sentOver = useRef<HoleResult[][]>([]);
  /** What these holes were read from goes with them: the Final result they were tapped over, or the club's card as `reading` has it. */
  const overResult = (read: readonly HoleResult[]) => under.current?.card.every((h, i) => h === (read[i] ?? null)) ?? false;
  const readFor = (cells: HoleResult[], base: HoleResult[]) => (overResult(base) ? base : sender.reading(cells, base));
  const standsOn = (cells: readonly HoleResult[], read: readonly HoleResult[]) =>
    under.current !== null && cells.every((h) => h === null) && under.current.card.every((h, i) => h === (read[i] ?? null)) ? under.current : null;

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
  /** A card of this match, saying whose it is and where it was made: what the club holds is told to the queue so too, because the queue may send that card itself (`late`). */
  const stamped = (cells: HoleResult[], read: HoleResult[]): QueuedTaps => queuedFor<HoleResult>({ strokes: cells, read }, props.sides, whose);
  /**
   * Every tap leaves this card so, onto the phone and on its way: the holes, what they have read, whether that is the Final result
   * they were tapped over, and what was sent before them and never answered for.
   */
  const queued = (cells: HoleResult[], read: HoleResult[]): QueuedTaps => sender.copyOf<QueuedTaps>({ ...stamped(cells, read), over: overResult(read) });
  /** One save of holes, naming no more than the copy says: a page from before the pair sends what it always did. */
  const sendHoles = (id: string, cells: HoleResult[], read: HoleResult[], seen?: Sides, madeIn?: string, from?: SaveFrom) =>
    from ? props.saveHoles(id, cells, read, seen, madeIn, from) : madeIn ? props.saveHoles(id, cells, read, seen, madeIn) : seen ? props.saveHoles(id, cells, read, seen) : props.saveHoles(id, cells, read);
  /** One save of a result, the same way. */
  const sendResult = (winner: "A" | "B" | "H", margin: string, given: ResultOnly | null, startedFrom: HoleResult[][], seen: Sides | undefined, madeIn: string | undefined, concession: string | undefined, unpressed: boolean, from: SaveFrom | undefined) =>
    from ? props.saveResult(m.id, winner, margin, given, startedFrom, seen, madeIn, concession, unpressed, from) : props.saveResult(m.id, winner, margin, given, startedFrom, seen, madeIn, concession, unpressed);
  const matchQueue = usePendingCard<QueuedTaps>({
    stageId: props.stageId ?? "play",
    // "match-a:", not the "match:" the card used while it turned round for a
    // holder on side B: a copy left on a phone under the old key holds that
    // holder's side first, and sending it now would give every hole on it to
    // the other side. Under a new key it is simply never picked up.
    playerId: `match-a:${m.id}`,
    drawnFrom: stamped(screen.cells, drawn),
    cells: (v) => fitCard<HoleResult>(v.strokes, holeCount),
    enabled: true,
    kept: whose,
    refusedIs: "again",
    keepsTheAnswer: false,
    resultOut,
    // Held until the MATCH is decided, not until every cell is filled: a match
    // won 5&4 is over with four holes nobody plays (Rule 3.2a(3)). Asked of the
    // round's length, since a short list would read as fewer holes left.
    // A copy for another pair is not this match's to hold back.
    holding: resultOut || (!forAnotherPair && !!props.submitWhole && !matchIsOverAfter(holes, holeCount, readFrom) && !standsOn(holes, screen.base)),
    send: async (value) => {
      const pressesThen = { ...presses.current };
      if (!queuedForThisDraw(value, page)) {
        // A copy for another pair, first and wholly here: nothing below is about it. None of it goes on this card, whatever the
        // answer, and it is sent past this card's sender. A refusal that was the last word lets this card open.
        const res = await sendAsMade<HoleResult>({
          matchId: m.id,
          copy: value,
          holes: holeCount,
          save: async (id, cells, read, seen, madeIn, from) => {
            const answer = await sendHoles(id, cells, read, seen, madeIn, from);
            return answer.ok ? { ok: true, card: answer.holes, ...ordered(answer) } : { ...refusalOf(answer, "Couldn't save."), ...ordered(answer), theirs: answer.holes };
          },
        });
        if (!res.ok) {
          matchQueue.letGoOrThrow(res, value);
          setTold({ words: res.error, open: res.open });
        }
        setForAnotherPair(null);
        if (res.ok) setPageIsOld(true);
        const { base } = now.current;
        return { serverHolds: stamped(base, base), theirsWins: true };
      }
      const stands = standsOn(value.strokes, value.read);
      if (stands) {
        const { winner, margin, nines: given } = stands.result;
        // The pair, where it was made and the order of its presses are the COPY's own (`QueuedMatchCard`), never this page's: here as with the holes.
        // "" and true: sent by the phone, not pressed, so it says that it drew no concession, and that nobody pressed it.
        const back = await sendResult(winner, margin, m.asksNines && winner !== "H" ? given ?? NO_NINES : null, [stands.card, ...sentOver.current], value.seen, value.madeIn, "", true, value.from);
        sender.answered(value.from, back);
        // Her own result has been saved while this was out, and stands for the match: what became of the old one moves nothing here.
        if (presses.current.saved !== pressesThen.saved) {
          return { serverHolds: stamped(fitCard<HoleResult>([], holeCount), now.current.base), theirsWins: true };
        }
        // Taken as a press the club has already, and somebody has entered something else since: that stands, and is drawn.
        const stoodSince = back.ok && (back.notIn?.length ?? 0) > 0;
        // This very result, and the nines the club holds on it. Given since by somebody else, they stand (Golf's ruling d3) and are what goes
        // back from here on; and where this phone's are others, the form says so, as after a press (`saveResult`).
        const theirs = stoodSince ? undefined : back.changed?.nines ?? back.nines;
        if (theirs || (back.ok && !stoodSince)) {
          sentOver.current = [];
          // Told to the sender too: the hole the result has replaced is this phone's own no more, and the same one from another phone is asked about.
          sender.replaced(stands.card);
          if (theirs && NINES.some((nine) => theirs[nine] !== (given?.[nine] ?? null))) {
            under.current = { card: stands.card, result: { ...stands.result, nines: theirs } };
            const others = NINES.some((nine) => (given?.[nine] ?? theirs[nine]) !== theirs[nine]);
            if (others) setResultSaved(false);
            // Taken with nothing said, so the form shows them: pressed with its blanks, it would put those over the club's. Not where
            // somebody has begun something else on it.
            else if (form.current.winner === winner && form.current.margin === margin && NINES.every((nine) => form.current.nines[nine] === (given?.[nine] ?? null))) setNines(theirs);
            setSavedNote(others ? ninesStoodWords(theirs, { a: sideA, b: sideB }, "phone", winner) : "");
          }
          return { serverHolds: stamped(fitCard<HoleResult>([], holeCount), stands.card) };
        }
        if (!stoodSince && (!back.changed || back.changed.result)) {
          setOpenNow(back.open ?? null);
          const no = refusalOf(back, "Couldn't save.");
          // Kept as the result it is. The card it was queued as has no hole on it, and would be read out as every hole taken off.
          if (matchQueue.letGo(no, { ...value, ...stands.result }, "result")) no.forGood = true;
          throw refusalThrown(no);
        }
        // Holes entered somewhere else since, or the match cleared, and none of this phone's own to set against it: the club's card
        // is drawn, and said. Cleared has the club's own sentence, for the other one says to tap what is missing.
        const held = fitCard<HoleResult>(back.changed?.holes, holeCount);
        // Another Final result is no card: the holes stay blank over it, as when the page opens on one.
        const shown = back.changed?.result ? fitCard<HoleResult>([], holeCount) : held;
        if (now.current.cells.every((h) => h === null)) {
          const other = back.changed?.result ? typedResultOf(held, back.changed.nines ?? NO_NINES) : null;
          under.current = other && { card: held, result: other };
          // Every hole sent from here named the result, and the result is gone: one that is not in `held` is refused from now on.
          sender.replaced(held);
          sender.drawnOver(now.current.cells, shown, []);
          take({ cells: shown, base: held });
          // A hole tapped and taken off while this was out left a blank card behind it: it would go as holes, over theirs.
          matchQueue.settle(stamped(shown, held));
          resultIsOff(pressesThen.made, (held.every((h) => h === null) && back.error) || RECOVERED_MATCH_SUPERSEDED);
        }
        // A hole tapped while this was out goes next, still read from the result: its own answer says that the result is gone.
        return { serverHolds: stamped(shown, held), theirsWins: true };
      }
      const over = overResult(value.read);
      if (over) sentOver.current = [...sentOver.current, value.strokes].slice(-(MAX_STARTING_CARDS - 1));
      // What was tapped is what is stored: the card and the row are both A-relative.
      let resultGone = false;
      // Holes not written where what stands is this page's own later score on a stroke card: drawn, and nothing said (Golf ruling 1).
      let own: number[] = [];
      const res = await sender({
        matchId: m.id,
        value,
        overResult: over,
        // The pair, where it was made and the order of its presses are the COPY's own (`QueuedMatchCard`), never this page's.
        save: async (id, cells, read, seen, madeIn, from) => {
          const answer = await sendHoles(id, cells, read, seen, madeIn, from);
          resultGone = answer.replaced !== undefined;
          own = holesNamed(answer.own, holeCount);
          return answer.ok ? { ok: true, card: answer.holes, ...ordered(answer) } : { ...refusalOf(answer, "Couldn't save."), ...ordered(answer), theirs: answer.holes ?? answer.replaced };
        },
      });
      if (!res.ok) setOpenNow(res.open ?? null);
      if (!res.ok && res.theirs) {
        // Every hole taken off while it was out: the result goes again as the result, and the club says if it holds another's holes.
        if (standsOn(now.current.cells, now.current.base)) {
          matchQueue.push(queued(now.current.cells, now.current.base));
          return "gone on";
        }
        // The hole reached the club first and found no match under it: the result it was tapped over has been taken off.
        if (resultGone && res.theirs.every((h) => h === null)) resultIsOff(pressesThen.made, RESULT_TAKEN_OFF);
        // A hole put back over this phone's own unheard tap is nobody's question: it counts as read, and goes with either answer.
        if (res.putBack && !over && !resultGone && !overResult(now.current.base)) take({ cells: now.current.cells, base: res.putBack(now.current.cells, now.current.base) });
        const { cells, base } = tappedHere();
        if (twoAnswers<HoleResult>({ shown: cells, base, stored: res.theirs, disputed: res.disputed })) {
          setAsked({ theirs: res.theirs, disputed: res.disputed });
          return "held";
        }
        // Tapped to agree while it was out: there is nothing to ask, and the rest goes on from the match as it stands.
        goOnFrom(adoptStored<HoleResult>(cells, base, res.theirs), res.theirs, []);
        return "gone on";
      }
      if (!res.ok) throw refusalThrown(res);
      // Her own result was saved in the same breath, over these holes: their answer moves nothing here, as above.
      if (presses.current.saved > pressesThen.saved) return { serverHolds: stamped(fitCard<HoleResult>([], holeCount), now.current.base), theirsWins: true };
      setAsked(null);
      said.add(res.changed?.filter((hole) => !own.includes(hole.index)));
      // READ BACK: the match as the row now holds it, another phone's holes with it.
      const cells = res.adopt(now.current.cells, over ? value.strokes : now.current.base);
      const held = res.serverHolds;
      const tappedSince = over && held !== null && cells.some((h, i) => h !== held[i]);
      // Tapped off again while it was out, and no hole is left: the result stays under the card, and goes again (`standsOn`).
      if (!tappedSince || cells.some((h) => h !== null)) {
        under.current = null;
        // Nor does the form go on saying that the result is saved, or what became of its nines (26 Dec 2026).
        setResultSaved(false);
        setSavedNote("");
        // The result is gone now, so a hole tapped since is sent as read from the holes, never from the result they replaced.
        if (tappedSince) goOn(cells, held, []);
        else {
          if (held) sender.drawnOver(now.current.cells, cells, []);
          take({ cells, base: held ?? now.current.base });
        }
      }
      return res.serverHolds ? { serverHolds: stamped(res.serverHolds, res.serverHolds), theirsWins: res.theirsWins } : "sent";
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
  const { recovered, clearRecovered, takeUp, push } = matchQueue;
  useEffect(() => {
    if (!recovered) return;
    // Forgotten only on a road that sends nothing of it. On the others it stays on the phone until the push has written over it.
    /**
     * FIRST, WHOSE IT IS (n13). A copy for a pair the match no longer holds is sent to the club as it was made, with its own
     * pair or none, and is never laid on this card: Ann's hole against Bea is Cat's hole on Cat v Ann.
     */
    if (!queuedForThisDraw(recovered, page)) {
      const copy: QueuedTaps = Array.isArray(recovered)
        ? { strokes: fitCard<HoleResult>(recovered as unknown as HoleResult[], holeCount), read: fitCard<HoleResult>([], holeCount) }
        : recovered;
      // Tapped over a Final result and every hole taken off again: there is no hole on it, and sent as one it would blank that result.
      if (copy.over && fitCard<HoleResult>(copy.strokes, holeCount).every((h) => h === null)) return clearRecovered();
      takeUp();
      setForAnotherPair({ names: namesOnTheCopy(copy) });
      push(copy);
      return;
    }
    if (Array.isArray(recovered)) {
      const old = recovered as unknown as HoleResult[];
      const fate = recoveredMatchCard(old, drawn, holeCount, []);
      if (fate === "send") {
        takeUp();
        sender.tookUp({ strokes: old });
        goOn(fitCard<HoleResult>(old, holeCount), drawn, null);
        return;
      }
      clearRecovered();
      if (fate === "conflict") setError(RECOVERED_MATCH_SUPERSEDED);
      return;
    }
    const cells = fitCard<HoleResult>(recovered.strokes, holeCount);
    const read = fitCard<HoleResult>(recovered.read, holeCount);
    const moved = drawn.some((h, i) => h !== read[i]);
    // Holes tapped before the match came in as a final result: they are not added to one (`writeTappedHoles`).
    if (phoned && moved) {
      clearRecovered();
      setError(RECOVERED_MATCH_SUPERSEDED);
      return;
    }
    // Tapped over a Final result that is gone: the card was blank, so only what is on it was tapped (`tappedHere`). A copy from a
    // page before 19 Dec 2026 does not say, and is told by the card it had read.
    const over = !phoned && (recovered.over ?? (moved && isResultWrittenOut(read)));
    const blank = fitCard<HoleResult>([], holeCount);
    if (over && cells.every((h) => h === null)) {
      clearRecovered();
      if (drawn.some((h) => h !== null)) setError(RECOVERED_MATCH_SUPERSEDED);
      return;
    }
    // This copy, and what was sent before it, may still be on the way: a hole taken off over one of them is sent again.
    const found = sender.remembers({ ...recovered, strokes: cells, read: over ? blank : read });
    const base = over ? blank : found;
    if (differsOnlyWhereUntouched(cells, base, drawn)) {
      if (!inDoubt(drawn)) {
        // Every hole of it is at the club already.
        sender.forgets();
        return clearRecovered();
      }
      takeUp();
      goOn(drawn, drawn, null);
      return;
    }
    takeUp();
    if (twoAnswers<HoleResult>({ shown: cells, base, stored: drawn })) goOn(cells, base, null);
    else goOn(adoptStored<HoleResult>(cells, base, drawn), drawn, null);
    // `goOn` reads nothing of this render but `push`, which is named, and a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recovered, clearRecovered, takeUp, push, drawn, holeCount]);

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
    // The next tap sends its holes again: with the order they were pressed in, or with none where the copy says none.
    sender.tookUp({ strokes: laid.cells, from: notTaken.copy.from });
    showNotTaken(queued(laid.cells, laid.base));
    // Read once, as the card opens. Whose page this is cannot change under a mounted card (`key`).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notTaken]);

  /**
   * The holes to go on with, and what they have read: on the screen and in the queue in one breath. `chosen`: those the person has just
   * answered about, with both in front of them. Null: a copy found on this phone, and no answer of the club's.
   */
  function goOn(cells: HoleResult[], read: HoleResult[], chosen: readonly number[] | null) {
    setAsked(null);
    if (chosen) sender.drawnOver(now.current.cells, cells, chosen);
    take({ cells, base: read });
    push(queued(cells, read));
  }
  /** The screen shows the club's own match, and an older save that was never answered may still change a hole of it. */
  function inDoubt(held: HoleResult[]) {
    return sender.reading(held, held).some((h, i) => h !== held[i]);
  }
  /**
   * WHAT THIS PHONE HAS TAPPED, AND WHAT TO SET IT AGAINST, once the club holds another match (19 Dec 2026). Over a Final result
   * the card opened blank, and blank is what its holes are compared with from here: set against the result written out, every
   * hole nobody had tapped read as one taken off, and the other phone's went. `under` stays, for the card still queued over it.
   */
  function tappedHere() {
    const { cells, base } = now.current;
    if (!overResult(base)) return { cells, base: readFor(cells, base) };
    const blank = fitCard<HoleResult>([], holeCount);
    take({ cells, base: blank });
    return { cells, base: readFor(cells, blank) };
  }
  /** The same from the club's own match, which this person has now seen. */
  function goOnFrom(cells: HoleResult[], held: HoleResult[], chosen: readonly number[]) {
    sender.holds(held, now.current.base);
    goOn(cells, held, chosen);
  }
  const question = asked && twoAnswers<HoleResult>({ shown: holes, base: readFor(holes, screen.base), stored: asked.theirs, disputed: asked.disputed });

  const filled = holes.filter((h) => h !== null).length;

  /** `seen`: what the person had seen there, as the card that drew the press has read it. An answer already there is taken off by its own button. */
  const setHole = (i: number, value: HoleResult, seen: { value: HoleResult } | null = sender.seenOn(i)) => {
    if (forAnotherPair) return;
    setOpenNow(null);
    tappedSinceResult.current = true;
    const { cells, base } = now.current;
    const next = [...cells];
    next[i] = (seen ? seen.value : next[i]) === value ? null : value;
    sender.pressed(i, next[i]);
    said.pressed(i);
    // "The result has been taken off" goes when she scores on. The tap that only takes her mistake off again leaves it: a hole tapped
    // on and off is answered between the two, and the sentence would be gone before she had read it.
    const scoresOn = next.some((h) => h !== null);
    setError((said) => (said === RESULT_SAVED_NOT_THE_HOLE || (scoresOn && said.endsWith(RESULT_TAKEN_OFF)) ? "" : said));
    take({ cells: next, base });
    // Onto the phone now, to the server a moment later — see matchQueue. The read goes with the holes.
    matchQueue.push(queued(next, readFor(next, base)));
  };

  // Try again THROUGH THE QUEUE, so it is kept, sent, read back and marked like any tap.
  const save = () => {
    if (forAnotherPair) return;
    setError("");
    const { cells, base } = now.current;
    matchQueue.push(queued(cells, readFor(cells, base)));
  };

  // The nines are asked where a Nassau reads this match, and never of a halve:
  // a halved match's two nines net to nothing whichever way they went.
  const asksNines = !!m.asksNines && resultWinner !== "H";

  const changed = { over: said.over, firstHole: props.firstHole ?? 1, sides: { a: sideA, b: sideB } };
  /** The result as typed, written out as the club stores it; and a match's standing in golf's words. */
  const typed = () => fitCard<HoleResult>(marginToHoles(resultWinner, resultMargin, holeCount), holeCount);
  const standing = (match: HoleResult[], result: boolean) => matchStandingText(resolveMatch(match, result ? 1 : storedMatchStart(match, m.startHole ?? 1)), sideA, sideB);

  /** Holes entered somewhere else come onto the card, with any of this phone's own the club has not got. */
  const takeInTheirs = (held: HoleResult[]) => {
    const { cells, base } = tappedHere();
    if (twoAnswers<HoleResult>({ shown: cells, base, stored: held })) return setAsked({ theirs: held });
    const next = adoptStored<HoleResult>(cells, base, held);
    if (next.some((h, i) => h !== held[i])) return goOnFrom(next, held, []);
    sender.holds(held, now.current.base);
    if (inDoubt(held)) return goOn(held, held, []);
    sender.drawnOver(now.current.cells, next, []);
    take({ cells: next, base: held });
    matchQueue.settle(stamped(held, held));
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
    // One press on the whole match, numbered as it is made: a hole tapped after it is a later one.
    let from = sender.whole();
    presses.current.made += 1;
    tappedSinceResult.current = false;
    setSavedNote("");
    setResultOut(true);
    startTransition(async () => {
      let club: ResultSaved = { ok: true };
      try {
        // A hole still on its way goes first, so the club's match is the one this person was looking at.
        await Promise.race([matchQueue.landed(), new Promise((r) => setTimeout(r, SEND_PATIENCE_MS))]);
        let seen = seenAtThePress(pressed, now.current.base);
        for (;;) {
          // A-relative like everything stored, and the answers are A, Halved, B as drawn.
          const res = await sendResult(resultWinner, resultMargin, asksNines ? nines : null, [seen], pairDrawn(props.sides), madeInAt(props.kept), m.concession, false, from);
          sender.answered(from, { ok: res.ok, writeNo: res.writeNo });
          // Taken, and not written where a later press of this page is in: what stands is asked about like any other.
          if (res.ok && !(res.notIn?.length && res.changed)) {
            club = res;
            break;
          }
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
            // The club holds something else, so the button is not to go on saying "Result saved" of an earlier press.
            setResultSaved(false);
            if (!res.changed.result) takeInTheirs(res.changed.holes);
            setError(words.kept);
            return;
          }
          seen = res.changed.holes;
          // Said again, over what the person has now been shown: another press.
          from = sender.whole();
        }
      } catch (e) {
        unstable_rethrow(e);
        setError(noSignal(e) ? NO_SIGNAL_PRESS_AGAIN : refusedOnPurpose(e) || "Couldn't save the result. It is still on this screen. Press Save result again.");
        return;
      } finally {
        setResultOut(false);
      }
      presses.current.saved += 1;
      // The same result, and other nines entered since: they stand, and this screen's were not saved (Golf's ruling d3, 25 Dec 2026).
      const theirs = asksNines ? club.changed?.nines : undefined;
      setResultSaved(!theirs);
      // The club now holds a result and no card: a hole tapped next starts a card of its own, having read that result.
      const written = typed();
      under.current = { card: written, result: { winner: resultWinner, margin: resultMargin, nines: theirs ?? (asksNines ? nines : null) } };
      sentOver.current = [];
      take({ cells: fitCard<HoleResult>([], holeCount), base: written });
      // A hole tapped since, on a card that has been left: its copy stays on the phone, and the match opened again says it is not saved.
      if (tappedSinceResult.current && !here.current) return;
      if (tappedSinceResult.current) setError(RESULT_SAVED_NOT_THE_HOLE);
      // The holes it replaced, with any not sent yet: none of them goes after it.
      matchQueue.settle(stamped(fitCard<HoleResult>([], holeCount), written));
      sender.replaced(written);
      // What the Nassau now holds, in the words its line uses (QS2): the nines the answer has, never the ones sent.
      setSavedNote(theirs ? ninesStoodWords(theirs, { a: sideA, b: sideB }, "phone", resultWinner) : asksNines && club.nines ? savedWithNinesWords(club.nines, resultWinner, { a: sideA, b: sideB }) : "");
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
  const ninesProblem = asksNines ? ninesRefusal(resultWinner, nines, { a: sideA, b: sideB }, resultMargin, m.side ? "sides" : "players") : null;
  const openIt = openNow && <OpenMatch name={openNow} />;
  /** What became of the result and its nines: under the form, and on the hole card while the result it is about still stands under a blank one. */
  const note = savedNote && (
    <p role="status" style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>
      {savedNote}
    </p>
  );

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

      {/* Over by a concession, so the way on is here, on both tabs: neither "Match over" box below says it as well. Where the scores
          go against it, the line beside them opens with this very sentence (`ConcessionBeneath`), and it is said once. */}
      {conceded && (!saidBeside || props.next) && (
        <div className="card elev-sm" style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
          {!saidBeside && (
            <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: "anywhere" }}>
              {conceded.absent ? `${gave} did not turn up for this match.` : `${gave} conceded this match, so ${won} is the winner.`}
            </p>
          )}
          {props.next}
        </div>
      )}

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

      {/* What it refused for good is said wherever it stands. "Match over" is not said of a match conceded, which has its own card above, nor of a
          result this card opened on and has since heard is gone. */}
      {entryMode === "result" && phonedOver && (matchQueue.noMoreTries || (!conceded && !(openedOn && under.current === null))) && (
        <div className="card elev-sm" style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
          <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>
            {/* Refused for good, the club holds something else by now, and its own sentence says what. */}
            {matchQueue.noMoreTries ? matchQueue.status.label : <>Match over: {matchStandingText(resolveMatch(storedCard, 1), sideA, sideB)}. Nothing more to enter.</>}
          </p>
          {!conceded && props.next}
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
          {note}
          {error && (
            <p role="alert" ref={bringIntoView} style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
              <Icon name="warning-circle" /> {error}
            </p>
          )}
          {openIt}
        </div>
      )}

      {entryMode === "holes" && (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {question && asked && (
          <div ref={bringIntoView}>
            <CardConflict
              kind="tapped"
              won={{ A: wonBy(sideA), H: "Halved", B: wonBy(sideB) }}
              mine={question.mine}
              theirs={question.theirs}
              pars={props.pars ?? []}
              firstHole={props.firstHole ?? 1}
              onKeepMine={() => {
                // Each hole asked about is said again, by somebody who has now seen the club's.
                sender.again(question.mine, askedAbout(question));
                goOnFrom(question.mine, asked.theirs, askedAbout(question));
              }}
              onTakeTheirs={() => {
                // The club's, said by somebody who has seen both: a press too, where this phone's own may still land.
                sender.theirs(askedAbout(question), question.mine, question.theirs, now.current.base);
                goOnFrom(question.theirs, asked.theirs, askedAbout(question));
              }}
            />
          </div>
        )}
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
          sync={forAnotherPair ? undefined : withChanged(matchQueue.holes, said.over.map((h) => h.index))}
          refusal={doing(matchQueue.refusal, `press ${TRY_SAVING_AGAIN}`)}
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
          seenOn={sender.seenOn}
          onPick={setHole}
        />

        {/* WHAT COMES, GOES OR GROWS AS HOLES ARE TAPPED STANDS UNDER THE CARD (1 Jan 2027). Over it, it moved the answers, and a tap on
            its way was lost or stepped to another hole. Never shorter while its match is open: at the page's end that moves them too. */}
        <div ref={keepsItsRoom()} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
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
          if (conceded) return null;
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
        <ConcessionBeneath match={m} holes={holes} />
        <ChangedHole {...changed} />
        {/* The club's nines were kept: said where the hole was taken off, never "Result saved" (its own press says that, on the form). */}
        {!resultSaved && filled === 0 && under.current && note}

        {error && (
          <p style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> {error}
          </p>
        )}

        {/* Where the holes are — saved as they are tapped, so there is no
            button to forget. Only a refusal offers one, to try by hand. */}
        <p role="status" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
          {/* A tapped hole is a switch: "press it again" took it off. The button below sends the card as it stands.
              "Sent" is not said beside "the result has been taken off": the next tap or press speaks again. */}
          {!(matchQueue.status.tone === "idle" && error.endsWith(RESULT_TAKEN_OFF)) && doing(statusWithChanged(matchQueue.status, changed), `press ${TRY_SAVING_AGAIN}`)}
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
            {TRY_SAVING_AGAIN}
          </button>
        )}
        </div>
      </div>
      )}

      <div ref={keepsItsRoom()} style={{ display: "flow-root" }}>{props.footer}</div>
    </>
  );
}
