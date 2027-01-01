"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ADVANCE_MS, useAdvanceSettle } from "./useAdvanceSettle";
import { TapNotTaken } from "./TapNotTaken";
import { StrokePad } from "./StrokePad";
import { useDistanceWords } from "./DistanceUnitProvider";
import { useSeenOnce } from "./useSeenOnce";
import { usePageIsLive } from "./usePageIsLive";
import { distinctLabels, firstName } from "@/lib/format";
import { MAX_STROKES_PER_HOLE, scoreMark, scoreWord } from "@/lib/domain/score-payload";
import { Icon } from "./Icon";
import { MicNote } from "./MicNote";
import { startDictation, type Dictation } from "@/lib/dictation";
import { holeStop, parseHoleTranscript } from "@/lib/domain/score-entry-input";
import { holeStoppedWords, micStoppedWords, spokenOver, spokenShutWords, type ShutToSpeech, type StoppedBy } from "@/lib/domain/spoken-holes";
import type { CardCell } from "@/lib/domain/card-write";
import { SpokenLeft, useSpokenLeft } from "./SpokenLeft";
import { firstToScore, holeComplete, nextPlace, type CardCursor } from "@/lib/domain/card-cursor";
import { nextHoleToPlay } from "@/lib/domain/next-hole";
import { pinLong, pinShort, type PinSheet } from "@/lib/domain/pin-sheet";
import { holeNumber } from "@/lib/domain/hole-number";
import type { Working } from "@/lib/domain/figure-working";
import { FigureWhy } from "./FigureWhy";
import type { HoleSync } from "@/lib/domain/pending-card";
import { HoleSyncMark, HoleSyncWords, holeSyncSaid } from "./HoleSync";

/**
 * One hole at a time, for everyone sharing the card.
 *
 * The unit of score entry is the tee group, not the player. In a fourball one
 * person keeps the card for all four, and they write down hole 7 four times
 * before anybody walks to the 8th. A player-first screen inverts that: score a
 * hole, change player, score the same hole, change player — the selector
 * becomes the inner loop of the round, which is exactly backwards, and it is
 * the mistake this component was written to avoid. Hole is the outer loop.
 *
 * (Flights are a different axis and are not this component's business. A tee
 * group routinely spans several flights — you group by tee time for pace of
 * play and score by flight for fairness — so grouping here by flight would put
 * players on the screen who are not standing next to the scorer.)
 *
 * ONE PAD, WHOEVER IS ON THE CARD (C2b, 11 Dec 2026): `StrokePad`, one press a
 * score. A group's players are tiles UNDER it (12 Dec 2026: above it four names
 * pushed the last key below the tab bar of a phone) and the pad belongs to the LIT
 * one, named on the line above the pad; a press scores them and lights the next with nothing on the hole, and the
 * press that finishes the hole moves everybody on (`card-cursor.ts`). The
 * steppers it replaced took two presses for a bogey, and a double tap on one
 * wrote a bogey for a par.
 *
 * NO KEY MOVES UNDER A PRESS. Whatever above the pad changes as scores go in
 * holds its room: the lit name. Everything else is said BELOW the pad, where it
 * can arrive at any time and move nothing a thumb is on: where the score is (and
 * a refusal), a typed 1, 2 or 3, a partner's signature, and the players' tiles.
 *
 * State lives in the parent, so this view and the full grid are two windows
 * onto one card and neither can drift from the other.
 */

export interface CardPlayer {
  id: string;
  name: string;
  /** Handicap strokes received on a given hole, from the real course-handicap
   *  allocation. Optional: an event with no ratings has none to show. */
  shotsOn?: (hole: number) => number;
  /**
   * Why that hole has those strokes, in one sentence (2026-10-24) — from
   * `strokesOnHole`, the function the strokes were allocated by. The one-player
   * pad's "1 stroke on this hole" opens it. Absent, the line is as it was.
   */
  shotsWhy?: (hole: number) => Working | null;
  /**
   * Exactly what to call this card, bypassing the "First L." shortening.
   *
   * For a card that is not a person: a foursomes SIDE plays one ball and keeps
   * one card, and "ZZ Walker & ZZ Partner" shortened as a name came out as
   * "ZZ P." — a side presented as an individual, on the screen where the
   * scorer decides whose number goes where (walked 2026-10-04).
   */
  label?: string;
  /**
   * THEIR CARD IS SIGNED, so it is shown and not offered (2026-10-09). A
   * marker keeping the group's cards could step a partner's certified card —
   * walked: Faye signed a 72, her partner pressed + on the 1st, and the card
   * went back to unsigned at 73 with nothing said to either of them. Under
   * Rule 3.3b a returned card is the committee's to correct. True of the
   * holder's own card too, until they press [[Change my card]].
   */
  signed?: boolean;
}

/**
 * THE MARKING IS NOT DRAWN HERE ANY MORE.
 *
 * This file used to hold a fourth copy of the under-par/over-par rule, and it
 * was the only one that drew with INLINE STYLES rather than the `.sc-score`
 * classes in design-system.css. Which is how its over-par corner came to be
 * 4px where every other score box in the app draws 3px — nothing reported it,
 * because copies of a rule agree right up until they do not, and a 1px corner
 * is exactly the size of drift nobody notices and nobody can explain later.
 *
 * `scoreMark` returns the class suffix and `design-system.css` owns the
 * drawing. The tiles' boxes carry `sc-score` for that reason, as the pad's does.
 */

/**
 * There was a second, private copy of `firstName` here, and with it the same
 * blind spot as the one in format.ts: two players in the same tee group
 * called Dave got two rows both headed "Dave".
 *
 * On this screen that is not merely confusing. One person keeps the card for
 * the whole group, the two rows are adjacent, and the score goes onto the
 * wrong card. `distinctLabels` widens only the names that clash, so a
 * fourball of four different first names looks exactly as it did.
 */

/**
 * Where the card is. ONE STATE, so the hole, whose score the pad takes and
 * whether the hole was finished when it was opened can never be read at
 * different moments. `from` is the press that brought the card here by itself.
 */
interface Place {
  hole: number;
  lit: string | null;
  wasComplete: boolean;
  from?: { hole: number; lit: string | null };
}

export function HoleByHoleCard({
  players,
  cards,
  pars,
  yards,
  strokeIndex,
  holes,
  onSet,
  meId,
  startHole = 1,
  showVoice = true,
  pins = [],
  firstHole = 1,
  pickedUp,
  onPickUp,
  seenPickedUp,
  voice = false,
  sync,
  refusal = "",
  readOnly = false,
  shutAs,
  spoken: keptByTheCard,
  stopMic = 0,
  onMicLost,
}: {
  /** Whether a card takes a spoken score, asked when the speech ENDS: one certified meanwhile takes none. Absent: every card does. */
  shutAs?: (playerId: string) => ShutToSpeech;
  /** What was said and not put in, where the screen keeps it and draws it (it has a full card too). Absent: kept and drawn here. */
  spoken?: Omit<ReturnType<typeof useSpokenLeft>, "kept">;
  /** Raised by a press outside this card that ends the listening (Certify): nothing heard goes in. */
  stopMic?: number;
  /** This card went, or drew other players, while somebody was speaking: nothing said goes in, and the screen above says so. Absent: said here, where this card is still drawn. */
  onMicLost?: () => void;
  /** The holes can be looked at and none changed: a copy for another pair is still on its way (`DrawnAgainNote` says so above). */
  readOnly?: boolean;
  /**
   * WHERE EACH HOLE'S SCORE IS — "On your phone", "Sent", "Not sent" — from
   * the card's queue (`usePendingCard().holes`), one per hole. Drawn as a mark
   * on the strip and in words at the hole. Absent on the organizer's entry
   * screen, which keeps no queue.
   */
  sync?: HoleSync[];
  /** The server's own words for a refusal, said at the hole beside "Not sent". */
  refusal?: string;
  /**
   * Offer the mic even when nobody on the card is known to be holding the
   * phone — a casual round's card (2026-10-06), whose voice entry stays on
   * the main screen whoever set the round up. Names and card order ("four
   * five three four") still resolve; only "me" needs `meId`.
   */
  voice?: boolean;
  /**
   * Which holes each card picked up on, and the control to say so. Two
   * callers, both where the Rules allow it: MATCH PLAY (2026-10-06), where a
   * pick-up is out of the hole and concedes it once the whole side is out;
   * and a STABLEFORD card (2026-10-08, Rule 21.1b), where it scores the
   * table's worst and net double bogey is recorded beside it. What was SAID of
   * the hole (`cardPickUps`), so a score pressed at that figure is a score.
   * Absent on a medal card, which must be holed out, so no other card grows a
   * button.
   */
  pickedUp?: Record<string, boolean[]>;
  onPickUp?: (playerId: string, hole: number, on: boolean) => void;
  /**
   * Was the hole picked up as this person had SEEN it, where somebody else's answer has only just been drawn there? Null: it is as it shows.
   * One button sets and takes off, so what a press means is read from that; the button goes on showing what the card holds.
   */
  seenPickedUp?: (playerId: string, hole: number) => boolean | null;
  /** The round's pin sheet, one entry per hole of the card. Empty for none. */
  pins?: PinSheet;
  /** The course's number for the first hole on this card — 10 on a back nine (`firstHoleOf`). */
  firstHole?: number;
  players: CardPlayer[];
  cards: Record<string, (number | null)[]>;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  holes: number;
  /** `bySpeech`: heard, not pressed. The screen may refuse one of those, and answers with why in words. */
  onSet: (playerId: string, hole: number, value: number | null, bySpeech?: boolean) => string | void;
  /**
   * The player holding the phone. When given, the hole gets a microphone:
   * "four five three four", or "Marcus five, me four". Names resolve against
   * THESE players only — see `parseHoleTranscript`.
   */
  meId?: string;
  /** Where the holder's group teed off, from the published sheet. 1 when unknown. */
  startHole?: number;
  /**
   * Whether to offer the microphone at all.
   *
   * The organizer's "Voice entry" setting (Play settings), carried by every
   * PLAYER caller — `PlayerCard`, `GroupScoring` and `/play`'s `PlayClient` —
   * since 2026-09-27; before that nothing passed it and the setting was never
   * read. Defaults TRUE so the organizer's own entry screen, which the setting
   * does not govern, behaves exactly as it did.
   *
   * It hides the mic and nothing else: the pad always renders. It is how a
   * misheard "four" for "five" gets fixed, which the mic's own
   * read-back line exists to prompt — removing them with the mic on would leave
   * a player who was misheard no way to correct it.
   */
  showVoice?: boolean;
}) {
  // Yards or metres — the course's own unit, from the nearest provider.
  const distance = useDistanceWords();
  // A score tapped before the page is live goes nowhere — see the hook.
  const live = usePageIsLive() && !readOnly;
  const [listening, setListening] = useState(false);
  const dictationRef = useRef<Dictation | null>(null);
  const [heard, setHeard] = useState("");
  /** Why nothing said was put in: not beside the microphone, which goes away with the pad of a certified card. */
  const [notTaken, setNotTaken] = useState("");
  /**
   * "Or say it: four, par, bogey" is how somebody learns the mic exists. Once
   * they have pressed it they know, and the line goes — the button and its
   * read-back stay. Shared with the full card's "Say the card" hint, so
   * learning it on one is learning it on both. `seen !== true` keeps it on the
   * server and the first render, where it sits beside a 48px button and so
   * moves nothing when it leaves.
   */
  const micHint = useSeenOnce("mic-hint");

  const strokesOf = (id: string) => cards[id] ?? new Array(holes).fill(null);
  const cellsOf = (id: string): CardCell[] => strokesOf(id).map((v: number | null, i: number) => (pickedUp?.[id]?.[i] === true ? "P" : v));
  const keptHere = useSpokenLeft(cellsOf);
  const spoken = keptByTheCard ?? keptHere;
  /** The card as `card-cursor` reads it. A pick-up finishes a hole as a score does. */
  const cursor: CardCursor = {
    players: players.map((p) => p.id),
    signed: (id) => players.some((p) => p.id === id && p.signed === true),
    done: (id, i) => strokesOf(id)[i] != null || pickedUp?.[id]?.[i] === true,
    holes,
  };
  // For the timer and the microphone, which answer after this render: the card as it is THEN.
  const now = useRef(cursor);
  now.current = cursor;
  const latest = useRef({ players, cellsOf, onSet, shutAs, onMicLost });
  latest.current = { players, cellsOf, onSet, shutAs, onMicLost };
  const openOn = (i: number, lit = firstToScore(now.current, i)): Place => ({ hole: i, lit, wasComplete: holeComplete(now.current, i) });

  // Open where the card has got to.
  //
  // With the phone's holder known, that is THEIR next hole in playing order —
  // `nextHoleToPlay`, the same number Today's "Finish my card · hole N next"
  // button names, so tapping it lands on the hole it promised. A group sent off
  // the 10th opens on the 10th, not the 1st. Without this, the group view
  // opened at the first hole nobody in the group had scored, which is hole 18
  // for a marker whose partners' cards the committee had already entered.
  //
  // Otherwise: the first hole nobody has scored yet. Not "the first hole
  // someone is missing" — scoring is allowed to be partial, so one player who
  // has not reported would pin the screen to hole 1 for the whole round while
  // everyone else played on.
  const [place, setPlace] = useState<Place>(() => {
    const last = Math.max(0, holes - 1);
    if (meId) {
      // 0 for a hole finished by picking up: only "is anything there" is asked of it.
      const mine = Array.from({ length: holes }, (_, i) => (cards[meId] ?? [])[i] ?? (cursor.done(meId, i) ? 0 : null));
      const next = nextHoleToPlay(mine, startHole);
      return openOn(next === null ? last : next - 1);
    }
    const fresh = Array.from({ length: holes }, (_, i) => i).find((i) => !players.some((p) => cursor.done(p.id, i)));
    return openOn(fresh ?? last);
  });
  const { hole } = place;
  const holeNow = useRef(hole);
  holeNow.current = hole;
  /**
   * WHOSE SCORE THE PAD TAKES. Kept, never worked out from who is missing: a
   * partner's card arriving from their own phone must not change whose key is
   * under the scorer's thumb. It moves on its own only when the lit card can no
   * longer be scored here (signed, or another group was opened).
   */
  const lit = players.find((p) => p.id === place.lit && !p.signed) ?? players.find((p) => p.id === firstToScore(cursor, hole));
  const litId = lit?.id ?? null;

  /** One label per player, in the same order, guaranteed to differ. */
  const shortened = distinctLabels(players.map((p) => p.name));
  const labels = players.map((p, i) => p.label?.trim() || shortened[i]);

  const par = pars[hole];
  /** The hole on the card, by the course's number. */
  const holeNo = holeNumber(hole, firstHole);
  const solo = players.length === 1;
  const labelOf = (id: string | null) => labels[players.findIndex((p) => p.id === id)] ?? "";

  /**
   * ONE PENDING ADVANCE, CANCELLED BY ANYTHING THAT MOVES THE CARD (2026-10-09).
   *
   * Each score set a bare 160ms timer to `go(hole + 1)`, captured at the hole
   * it was set on and cancelled by nothing. A player who moved on themselves —
   * the strip, Next — inside that window was yanked back by the stale timer,
   * and their next score landed on the hole behind: walked on a member's card,
   * the 12th's 3 written over the 11th. So there is one timer, any navigation
   * clears it, and when it fires it advances only from the place it was set on.
   */
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelAdvance = () => {
    if (advance.current) clearTimeout(advance.current);
    advance.current = null;
  };
  useEffect(() => cancelAdvance, []);
  // B117: a pad tap in the first 400ms of the new hole, or of the next player, is the second half of a double-tap.
  const settle = useAdvanceSettle();
  const go = (next: number) => {
    cancelAdvance();
    settle.clear(); // a deliberate move ends the window
    setPlace(openOn(Math.max(0, Math.min(holes - 1, next))));
  };
  /** Tapping a name: how one score on the hole is put right, and how a typed one is finished. */
  const light = (id: string) => {
    cancelAdvance();
    settle.clear();
    setPlace(openOn(hole, id));
  };
  const advanceFrom = (from: Place) => {
    cancelAdvance();
    settle.stamp();
    advance.current = setTimeout(() => {
      advance.current = null;
      if (from.lit === null) return;
      const to = nextPlace({ ...now.current, hole: from.hole, player: from.lit, wasComplete: from.wasComplete });
      if (to.hole === from.hole && to.player === from.lit) return;
      settle.markAdvanced();
      setPlace((p) => (p === from ? { ...openOn(to.hole, to.player), from } : p));
    }, ADVANCE_MS);
  };
  // The lit card was signed, or is not on the card any more: the pad is somebody else's now, and a tap on its way
  // was not meant for them. Before the browser can deliver one.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- asked on every draw; it ends at once when the two agree, which its own write makes them
  useLayoutEffect(() => {
    if (place.lit === litId) return;
    cancelAdvance();
    settle.stamp();
    settle.markAdvanced();
    setPlace(openOn(hole, litId));
  });

  /**
   * A REFUSAL COMES INTO VIEW BY ITSELF. It is said under the pad (a line above it would move the keys under the thumb),
   * and on a 568px phone that is below the screen: the scorer saw "Not saved" and could not see why. Scrolled to as it
   * arrives, or when the hole it is about is opened, the least that shows it. No key moves on the page.
   */
  const sayHere = useRef<HTMLDivElement | null>(null);
  const refusedHere = sync?.[hole] === "refused" || sync?.[hole] === "notSaved";
  useEffect(() => {
    if (refusedHere) sayHere.current?.scrollIntoView?.({ block: "nearest" });
  }, [refusedHere, hole]);

  /** The name each tile shows: the first name, or where two share one the initial and last word (never the same twice). */
  const tileLabels = labels.map((label, n) => {
    const p = players[n];
    if (p.label?.trim() || label === firstName(p.name)) return label;
    const words = p.name.trim().split(/\s+/);
    return words.length < 2 ? label : `${words[0][0]} ${words[words.length - 1]}`;
  }).map((t, n, all) => (all.filter((x) => x.toLowerCase() === t.toLowerCase()).length > 1 ? labels[n] : t));

  /**
   * `moveOn` is false while a score is being TYPED: "10" arrives as "1" then
   * "0", and advancing on the "1" recorded a 10 as an ace and threw the "0" at
   * the next hole (walked 2026-10-09: GROSS 1, TO PAR -3 on a par 4). The pad's
   * buttons are one deliberate value each and move on; the typed box moves on
   * at Enter, and on a group's card at a finished figure (`typed`).
   */
  const set = (playerId: string, v: number | null, moveOn = true) => {
    if (moveOn && settle.refused()) return;
    onSet(playerId, hole, v);
    spoken.pressed(playerId, hole);
    setNotTaken("");
    if (moveOn && v != null) advanceFrom(place);
    else cancelAdvance();
  };

  /** The 1, 2 or 3 just typed, for whom and on which hole: what the line under the pad says is still to come. */
  const [waiting, setWaiting] = useState<{ id: string; hole: number; v: number } | null>(null);

  /**
   * A FIGURE TYPED FOR ONE OF SEVERAL. 4 to 30: no digit can follow it, so it is
   * finished, and the next player is lit as a key lights them. Only Enter did
   * that, an iPhone's number pad has no Enter, and the next key pressed was the
   * next player's score over this one's 10. A 1, 2 or 3 waits: "10" starts as "1".
   * One player's card waits for Enter or Next whatever is typed.
   */
  const typed = (playerId: string, v: number | null) => {
    if (!solo && settle.refused()) return;
    set(playerId, v, false);
    if (!solo && v !== null && v * 10 > MAX_STROKES_PER_HOLE) advanceFrom(place);
    setWaiting(!solo && v !== null && v * 10 <= MAX_STROKES_PER_HOLE ? { id: playerId, hole, v } : null);
  };

  /**
   * SAY THE HOLE. One press, one hole, the whole group. What was heard is
   * written through `onSet` exactly as taps are, then read back in a line so
   * a misheard "four" for "five" is seen and fixed on the pad. It never moves
   * the hole: what was heard has to be read first, and the tap that fixes it
   * does not move it either (`wasComplete`).
   *
   * THE HOLE AND WHAT EACH CARD HELD THERE ARE THOSE OF THE PRESS
   * (`spoken-holes.ts`). A player whose hole was changed while they spoke keeps
   * what it says now, and it is said; the others' scores go in. Whether a card
   * is certified, and what it holds, is asked of the card as it is THEN.
   */
  const speech = useRef<object | null>(null);
  /** Nothing heard from here goes in, what a browser hands over after it was stopped included. */
  const dropSpeech = (by: StoppedBy) => {
    if (speech.current === null) return;
    speech.current = null;
    dictationRef.current?.stop();
    setListening(false);
    // Said once: by the screen above where it can, for this pad may be gone.
    if (by === "card" && latest.current.onMicLost) latest.current.onMicLost();
    else setNotTaken(micStoppedWords(by));
  };
  const onTheCard = players.map((p) => p.id).join(" ");
  // The cards on the screen are others now, or it is gone: a score said for one is never put on another.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- it reads refs only, and must run as the cards change
  useEffect(() => () => dropSpeech("card"), [onTheCard]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the same, as Certify is pressed
  useEffect(() => () => dropSpeech("certify"), [stopMic]);
  const listen = () => {
    // A second tap stops it. The ring said "listening" and the tap did
    // nothing, so the only way to stop the mic was to wait for it to give up.
    // What was said before it still goes in: that tap ends the sentence.
    if (listening) {
      dictationRef.current?.stop();
      dictationRef.current = null;
      setListening(false);
      return;
    }
    setHeard("");
    setNotTaken("");
    micHint.markSeen();
    const pressed = players.map((p) => ({ id: p.id, name: p.name, isMe: p.id === meId, signed: p.signed, shut: shutAs?.(p.id) ?? "", from: { start: hole, held: cellsOf(p.id) } }));
    speech.current = pressed;
    const started = startDictation({
      onTranscript: (transcript) => {
        if (speech.current !== pressed) return;
        speech.current = null;
        const got = parseHoleTranscript(transcript, pressed, par ?? 4, holeNo);
        const put: string[] = [];
        const why: string[] = [];
        for (const { id, signed, shut, from } of pressed) {
          const figure = got[id];
          if (figure === undefined) continue;
          const as = latest.current.shutAs?.(id) || (latest.current.players.find((p) => p.id === id)?.signed ? "certified" : "");
          if (as !== "") {
            why.push(spokenShutWords(as, solo ? {} : { who: labelOf(id), figure, already: signed || shut !== "" }));
            continue;
          }
          const over = spokenOver(from, [figure], latest.current.cellsOf(id));
          spoken.add(id, over.left);
          if (over.put.length === 0) continue;
          const refused = latest.current.onSet(id, hole, figure, true);
          if (typeof refused === "string") why.push(refused);
          else {
            spoken.pressed(id, hole);
            put.push(id);
          }
        }
        setNotTaken([...new Set(why)].join(" "));
        const any = Object.keys(got).length > 0;
        if (any) {
          cancelAdvance();
          const c = now.current;
          const heardAll = holeComplete({ ...c, done: (id, i) => c.done(id, i) || (i === hole && put.includes(id)) }, hole);
          setPlace((p) => (p.hole === hole ? { ...p, wasComplete: heardAll } : p));
        }
        const stopped = holeStoppedWords(holeStop(transcript, pressed, par ?? 4, holeNo), holeNo, solo);
        // She may be on another hole by now, and a score tapped there puts nothing right on this one.
        const movedOn = holeNow.current !== hole;
        const what = `Heard “${transcript}”${movedOn ? ` for hole ${holeNo}` : ""}`;
        const fix = movedOn ? `To change it, go back to hole ${holeNo}.` : solo ? "Check it, and tap the right score to fix it." : "Check them. Tap a name to fix one.";
        setHeard(
          (put.length
            ? `${what} — ${put.map((id) => `${labelOf(id)} ${got[id]}`).join(", ")}. ${fix}`
            : any || stopped
              ? `${what}.`
              : `${what} but no scores in it. Try “four five three four”.`) + (stopped && ` ${stopped}`),
        );
      },
      onError: () => {
        if (speech.current === pressed) setHeard("Didn’t catch that. Try again, or tap the scores in.");
      },
      onEnd: () => {
        if (speech.current !== null && speech.current !== pressed) return;
        speech.current = null;
        setListening(false);
      },
    });
    dictationRef.current = started;
    if (started) setListening(true);
    else {
      speech.current = null;
      setHeard("This browser can’t listen. Tap the scores in instead.");
    }
  };

  /**
   * THE HOLE STRIP KEEPS THE CURRENT HOLE IN VIEW. At a thumb-sized 36px a
   * button, eighteen of them are wider than a phone and the strip scrolls —
   * so moving to the 14th must bring the 14th on screen, or the strip shows
   * holes 1 to 9 while the card says 14. Scrolled on the strip itself, never
   * with `scrollIntoView`, which would also move the page under the scorer.
   */
  const stripRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const chip = strip?.children[hole] as HTMLElement | undefined;
    if (!strip || !chip) return;
    const left = chip.offsetLeft - strip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2;
    strip.scrollLeft = Math.max(0, left);
  }, [hole]);

  /**
   * Said, not tapped — a round button beside the hole rather than a
   * full-width bar, so the pad stays above the fold on a phone. The name says
   * what it does for a screen reader; the ring says it is listening.
   */
  // Nor where every card is signed: there is nothing for it to write.
  const micOn = !!(meId || voice) && showVoice && !players.every((p) => p.signed);
  const micButton = micOn ? (
    <button
      type="button"
      className="btn btn-secondary"
      onClick={listen}
      aria-pressed={listening}
      aria-label={solo ? `Say your score for hole ${holeNo}` : `Say the scores for hole ${holeNo}`}
      style={{
        width: 48,
        height: 48,
        minHeight: 48,
        padding: 0,
        borderRadius: "50%",
        justifyContent: "center",
        flex: "none",
        boxShadow: listening ? "0 0 0 3px var(--color-accent)" : undefined,
      }}
    >
      <Icon name="microphone" style={{ fontSize: 20 }} />
    </button>
  ) : null;
  /* aria-live, NOT role="status": the card's save line is THE status of this
     screen (offline.spec finds it by that role), and a hint that is always
     there is not a status — only what was heard needs announcing, which a
     polite live region does. */
  const micWords = micOn ? (
    <span style={{ fontSize: 14, lineHeight: 1.45, color: "var(--color-neutral-400)", minWidth: 0 }} aria-live="polite">
      {listening
        ? "Listening…"
        : heard ||
          (micHint.seen === true
            ? ""
            : solo
              ? "Or say it: “four”, “par”, “bogey”."
              : !meId
                ? // Nobody here is "me", so the example must not use the word.
                  `Or say them in card order: “${players.map((_, i) => ["four", "five", "four", "three"][i % 4]).join(", ")}”.`
                : `Or say it: “${(players.find((p) => p.id !== meId)?.name ?? "").split(" ")[0] || "Sam"} five, me four”.`)}
    </span>
  ) : null;

  const pickedAt = (id: string, i: number) => pickedUp?.[id]?.[i] === true;

  /** One player's hole in words. THE PICK-UP FIRST: it is there only because it was pressed, and the figure beside it is
      the handicap's, never a score anybody played. */
  const said = (id: string, i: number) => {
    const v = strokesOf(id)[i];
    const word = scoreWord(v, pars[i]).toLowerCase();
    return pickedAt(id, i) ? "picked up" : v != null ? <><strong>{v}</strong>{word && `, ${word}`}</> : "no score yet";
  };
  /** The hole before this one, as it was taken: one player in words, a group in figures. */
  const readBack = (i: number) => (
    <>
      Hole {holeNumber(i, firstHole)}:{" "}
      {solo
        ? said(players[0].id, i)
        : !players.some((p) => cursor.done(p.id, i))
          ? "no score yet"
          : players.map((p, n) => {
              const v = strokesOf(p.id)[i];
              return (
                <span key={p.id}>
                  {n > 0 && ", "}
                  {labels[n]} {v != null || pickedAt(p.id, i) ? <strong>{pickedAt(p.id, i) ? "X" : v}</strong> : "no score yet"}
                </span>
              );
            })}
      {solo && <span className="sr-only">. Now hole {holeNo}.</span>}
    </>
  );

  const holeDone = (i: number) => holeComplete(cursor, i);
  const holeStarted = (i: number) => players.some((p) => cursor.done(p.id, i));
  const shotsDrawn = players.some((p) => pars.some((_, i) => p.shotsOn?.(i)));

  /**
   * Swipe between holes.
   *
   * The way a phone is actually held walking up the next fairway — one hand,
   * thumb across the screen. The Previous/Next buttons stay: swipe is an
   * addition, never the only way through, because it is invisible and
   * undiscoverable on its own and impossible with a glove.
   *
   * Horizontal intent only, and a real distance: a vertical drag is the page
   * scrolling, and a 12px twitch while tapping a score is not a swipe.
   */
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.changedTouches[0];
    touch.current = { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touch.current;
    touch.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    go(dx < 0 ? hole + 1 : hole - 1);
  };

  /** Whose score the pad takes, this hole's shots, and Picked up at its right. Its height is held on every hole of a card
   *  that ever draws it, so the keys never move between holes or players. One player's is above the pad; a group's is under it. */
  const whoLine = lit && (!solo || onPickUp || shotsDrawn) && (
    <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: solo || onPickUp ? 44 : 20, marginTop: 8 }}>
      <div className="sc-who">
        <ShotsLine player={lit} hole={hole} label={solo ? undefined : labelOf(lit.id)} />
        {!solo && players.map((p) => <span key={p.id} aria-hidden="true" data-room={longestLine(p, labelOf(p.id), holes)} />)}
      </div>
      {onPickUp && (
        <PickUpToggle
          name={lit.name}
          hole={holeNo}
          on={pickedAt(lit.id, hole)}
          live={live}
          holding={settle.holding}
          // ONE WIDTH, pressed or not, so a press re-wraps neither the shots nor the button. 124px is the
          // least that holds the longer words in two lines (34px of the 44); past 204 they are one line.
          style={{ flex: "0 0 clamp(124px, 50%, 204px)", padding: "0 8px" }}
          asSeen={() => seenPickedUp?.(lit.id, hole) ?? null}
          onToggle={(on) => {
            // The second half of a double tap is not "undo": it left the hole blank with nothing said.
            if (settle.refused() || (!on && settle.justTapped())) return;
            onPickUp(lit.id, hole, on);
            spoken.pressed(lit.id, hole);
            setNotTaken("");
            // Out of the hole is a hole finished: on to the next.
            if (on) advanceFrom(place);
            else cancelAdvance();
          }}
        />
      )}
    </div>
  );

  return (
    <div>
      {/* Position in the round, and which holes are in. Doubles as navigation,
          so a hole written down wrong is two taps away. */}
      <div ref={stripRef} style={{ display: "flex", gap: 4, marginBottom: 10, overflowX: "auto", paddingBottom: 2 }}>
        {Array.from({ length: holes }, (_, i) => {
          const done = holeDone(i);
          const part = !done && holeStarted(i);
          const here = i === hole;
          return (
            <button
              key={i}
              type="button"
              className="hole-nav-btn"
              onClick={() => go(i)}
              aria-label={`Hole ${holeNumber(i, firstHole)}${done ? ", complete" : part ? ", partly scored" : ", not scored"}${holeSyncSaid(sync?.[i])}`}
              aria-current={here ? "true" : undefined}
              data-sync={sync?.[i]}
              style={{
                position: "relative",
                flex: "1 0 auto",
                // 36 x 40, from 26 x 30 (2026-10-05): the most-tapped control
                // on the most-used screen. A coarse pointer lifts the height
                // to 44 in globals.css; the width is what this sets.
                minWidth: 36,
                height: 40,
                fontSize: 15,
                fontVariantNumeric: "tabular-nums",
                fontWeight: here ? 700 : 500,
                cursor: "pointer",
                borderRadius: 6,
                border: here ? "2px solid var(--color-accent)" : "1px solid var(--color-divider)",
                background: done
                  ? "var(--color-accent-900)"
                  : part
                    ? "color-mix(in srgb, var(--color-accent) 8%, transparent)"
                    : "transparent",
                color: "var(--color-text)",
              }}
            >
              {holeNumber(i, firstHole)}
              {sync && <HoleSyncMark sync={sync[i] ?? "none"} />}
            </button>
          );
        })}
      </div>

      <div
        className="card elev-sm"
        style={{ padding: 14, touchAction: "pan-y" }}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.09em", textTransform: "uppercase", color: "var(--color-neutral-400)" }}>
              Hole
            </div>
            <div style={{ fontFamily: "var(--font-heading)", fontSize: 42, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
              {holeNo}
            </div>
          </div>
          {/* The mic beside the number, where the eye already is. */}
          {micButton}
          <div style={{ textAlign: "right", fontSize: 15, lineHeight: 1.45, color: "var(--color-neutral-400)" }}>
            <div>Par <strong style={{ color: "var(--color-text)", fontSize: 20 }}>{par ?? "—"}</strong></div>
            {/* A length of 0 is a card with no yardage on it, not a hole of
                nought yards — "0 yds" on the first tee reads as a broken card.
                The length and the index share one line. */}
            <div style={{ fontVariantNumeric: "tabular-nums" }}>
              {[(yards[hole] ?? 0) > 0 ? `${yards[hole]} ${distance.short}` : "", strokeIndex[hole] != null ? `S.I. ${strokeIndex[hole]}` : ""]
                .filter(Boolean)
                .join(" · ")}
            </div>
            {/* Where the hole is cut today, from the committee's pin sheet. A sheet with a hole missing keeps
                the line, or the keys would sit higher on that hole than on the one before it. */}
            {pins.some(Boolean) && (
              <div style={{ fontVariantNumeric: "tabular-nums", minHeight: "1.45em" }}>
                {pins[hole] && (
                  <>
                    {/* The long form is read aloud; an aria-label here, on a
                        role-less div, was ignored and the short code read instead. */}
                    <span aria-hidden="true">
                      Pin <strong style={{ color: "var(--color-text)" }}>{pinShort(pins[hole])}</strong>
                    </span>
                    <span className="sr-only">{`Pin: ${pinLong(pins[hole])}`}</span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {lit && <TapNotTaken show={settle.flash} who={solo || (place.from && place.from.hole !== hole) ? `Hole ${holeNo}` : labelOf(lit.id)} />}

        {/* THE PLAYERS ARE ONE ROW ABOVE THE PAD, 52px high whatever the names are (12 Dec 2026): the scorer's question is
            "who is missing?", and under the keys it needed a scroll. The row takes the place of the line that says whose
            score the keys take, which a group now has UNDER the keys, so no name can move a key. */}
        {!solo && (
          <div className="sc-tiles">
            {players.map((p, n) => {
              const v = strokesOf(p.id)[hole] ?? null;
              const shots = p.shotsOn?.(hole) ?? 0;
              const word = scoreWord(v, par).toLowerCase();
              const up = pickedAt(p.id, hole);
              const score = up ? "picked up" : v != null ? `${v}${word && `, ${word}`}` : "not scored";
              return (
                <button
                  key={p.id}
                  type="button"
                  className="sc-tile"
                  onClick={() => light(p.id)}
                  disabled={!live || p.signed}
                  aria-current={p.id === litId ? "true" : undefined}
                  aria-label={`${p.name}, hole ${holeNo}${par ? `, par ${par}` : ""}: ${score}${shots > 0 ? `, receives ${shots} shot${shots === 1 ? "" : "s"}` : shots < 0 ? `, gives back ${-shots} shot${shots === -1 ? "" : "s"}` : ""}${p.signed ? ", signed" : ""}`}
                >
                  <span>{tileLabels[n]}</span>
                  {/* The X before the figure, as the read-back says it, and no mark of a score nobody made. */}
                  <b className={`sc-score${up ? "" : scoreMark(v, par)}`}>{up ? "X" : (v ?? "–")}</b>
                  {shots > 0 && <i aria-hidden="true">{"•".repeat(shots)}</i>}
                </button>
              );
            })}
          </div>
        )}

        {lit && (
          <>
            {solo && whoLine}
            <StrokePad
              label={solo ? `Score for hole ${holeNo}` : `Score for ${labelOf(lit.id)}, hole ${holeNo}`}
              boxLabel={solo ? `Strokes on hole ${holeNo}` : `Strokes for ${lit.name} on hole ${holeNo}`}
              par={par}
              // A pick-up is the button above, lit: no key on the pad was pressed for it.
              strokes={pickedAt(lit.id, hole) ? null : (strokesOf(lit.id)[hole] ?? null)}
              onPick={(v, moveOn) => (moveOn === false ? typed(lit.id, v) : set(lit.id, v))}
              onDone={() => !settle.refused() && advanceFrom(place)}
              onType={cancelAdvance}
              live={live}
              holding={settle.holding}
            />
            {!solo && whoLine}
          </>
        )}

        {/* A signed card on its own has no tile and no pad to show the score on. */}
        {solo && !lit && <p style={{ margin: "10px 0 0", fontSize: 18 }}>{said(players[0].id, hole)}</p>}

        {/* BELOW THE PAD, because they come and go when they like: a refusal is several lines, arrives a second
            after the press and leaves with the next one, and a partner may sign on their own phone at any time. */}
        {/* Where this hole's score is, in words: on the phone, sent, or not sent and why. ONE slot, and a refusal
            is said in it, in the server's words: the line's height is held on a blank hole, so the words arriving
            move nothing under the thumb. (It was above the pad, 21px at 393 and 41 at 320 of blank over the keys, and
            a refusal said below the pad was out of sight on a 568px phone.) */}
        {sync && (
          <div ref={sayHere} className="sc-sync">
            <HoleSyncWords sync={sync[hole]} refusal={refusal} />
          </div>
        )}
        {/* A 1, 2 OR 3 TYPED: more may follow (a 10), so the card waits, and says so. Held at two lines, always, so the
            words arriving move no key. A polite live region, so a screen reader hears it once. It goes with the next
            digit, a tap on a name, Enter or the light moving on: it is only true of the lit player's own figure. */}
        {!solo && (
          <p data-waiting-digit aria-live="polite" style={{ margin: "8px 0 0", minHeight: 42, fontSize: 14, lineHeight: 1.45 }}>
            {lit && waiting && waiting.id === lit.id && waiting.hole === hole && strokesOf(lit.id)[hole] === waiting.v
              ? `${labelOf(lit.id)}: ${waiting.v} so far. Type another digit for 10 or more, or tap the next name.`
              : ""}
          </p>
        )}

        {players.map((p, n) => p.signed && p.id !== meId && (
          <p key={p.id} style={{ margin: "8px 0 0", fontSize: 14, lineHeight: 1.45 }}>
            {labels[n]}’s card is {shutAs?.(p.id) === "approved" ? "approved, so it takes no score here. Only the organizer can reopen it." : "signed or flagged, so it takes no score here. If it is wrong, tell them or the committee."}
          </p>
        ))}
        {/* What the last press did, for a screen reader: the key keeps the focus while the pad changes hands. */}
        {!solo && (
          <span className="sr-only" aria-live="polite">
            {place.from?.lit && lit && (
              <>
                {labelOf(place.from.lit)} {said(place.from.lit, place.from.hole)}. Now {place.from.hole !== hole && `hole ${holeNo}, `}
                {labelOf(lit.id)}.
              </>
            )}
          </span>
        )}

        {/* What the mic heard, and what it does, under the scores — so the
            scores themselves start right under the hole. */}
        {micOn && (
          <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
            {micWords}
            <MicNote />
          </div>
        )}
        {/* Under it, for these come and go: what was said and is not on the card. */}
        {notTaken && (
          <p role="status" style={{ margin: "8px 0 0", fontSize: 14, lineHeight: 1.45 }}>
            {notTaken}
          </p>
        )}
        {!keptByTheCard && <SpokenLeft cards={players.map((p, n) => ({ who: solo ? "" : labels[n], left: p.signed ? [] : spoken.of(p.id) }))} firstHole={firstHole} />}
      </div>

      {/* THE READ-BACK (C2a). The card moves on 160ms after a press, so the score just entered is
          read here, and Previous goes back to it. Below the pad, its line held, so it moves no key;
          a group's is held at two lines, so it does not move Next either. */}
      <p
        aria-live={solo ? "polite" : undefined}
        aria-atomic={solo ? "true" : undefined}
        className="text-muted"
        style={{ minHeight: solo ? 22 : 42, margin: "10px 0 0", fontSize: 14, lineHeight: 1.5 }}
      >
        {hole > 0 && readBack(hole - 1)}
      </p>

      {/* A named group of two: a screen reader hears what Previous and Next step through, and the
          console sweep (`e2e/console-sweep.ts`, rule 2) knows a pager at the end of its run by this shape. */}
      <div role="group" aria-label="Holes" style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button type="button" className="btn btn-secondary" onClick={() => go(hole - 1)} disabled={hole === 0} style={{ flex: 1, minHeight: 46 }}>
          <Icon name="caret-left" /> Previous
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => go(hole + 1)} disabled={hole === holes - 1} style={{ flex: 1, minHeight: 46 }}>
          Next <Icon name="caret-right" />
        </button>
      </div>
    </div>
  );
}

/**
 * "Picked up" — out of the hole, in match play. A toggle, pressed state and
 * all, so a scorer can see it is on and take it back. Its 44px height is the
 * on-course touch minimum.
 */
function PickUpToggle({
  name,
  hole,
  on,
  asSeen,
  onToggle,
  style,
  live = true,
  holding = false,
}: {
  name: string;
  hole: number;
  on: boolean;
  /** Whether it was on as the person had seen it, where that is not yet what is drawn (`seenPickedUp`): asked at the press. */
  asSeen: () => boolean | null;
  onToggle: (on: boolean) => void;
  style?: React.CSSProperties;
  /** False until the page's script is running: a tap before then is lost. */
  live?: boolean;
  /** B117: the card has just moved on; the pad is not taking taps for a moment (aria-disabled, never disabled). */
  holding?: boolean;
}) {
  return (
    <button
      type="button"
      className="btn btn-secondary"
      aria-pressed={on}
      aria-label={`${name} picked up on hole ${hole}`}
      disabled={!live}
      aria-disabled={holding ? "true" : undefined}
      onClick={() => onToggle(!(asSeen() ?? on))}
      style={{
        minHeight: 44,
        fontSize: 14,
        // "Picked up — tap to undo" wraps beside the shots on a 320px phone; held, it is not dimmed.
        whiteSpace: "normal",
        opacity: holding ? 1 : undefined,
        ...style,
        ...(on ? { borderColor: "var(--color-accent)", color: "var(--color-accent-200)", fontWeight: 600 } : {}),
      }}
    >
      <Icon name={on ? "check" : "x"} /> {on ? "Picked up — tap to undo" : "Picked up"}
    </button>
  );
}

/** "• 1 shot", "++ 2 shots given back", or nothing. */
function shotsWords(shots: number): string {
  const n = Math.abs(shots);
  return n === 0 ? "" : `${(shots > 0 ? "•" : "+").repeat(n)} ${n} shot${n === 1 ? "" : "s"}${shots > 0 ? "" : " given back"}`;
}

/** The longest line this player's name and shots make on any hole: the room the line above the pad holds for them. */
function longestLine(player: CardPlayer, label: string, holes: number): string {
  const words = Array.from({ length: holes }, (_, i) => shotsWords(player.shotsOn?.(i) ?? 0));
  const longest = words.reduce((a, b) => (b.length > a.length ? b : a), "");
  return longest ? `${label} · ${longest}` : label;
}

/** "• 1 shot on this hole", or a group's "Ben · • 1 shot"; it opens its reason when one was handed down (`strokesOnHole`'s). */
function ShotsLine({ player, hole, label }: { player: CardPlayer; hole: number; label?: string }) {
  const words = shotsWords(player.shotsOn?.(hole) ?? 0);
  if (!words && !label) return null;
  const mark = label ? words : `${words} on this hole`;
  return (
    <div>
      {label}
      {label && words && " · "}
      {words && <FigureWhy figure={mark} working={player.shotsWhy?.(hole) ?? null} name={mark} shape="inline" />}
    </div>
  );
}
