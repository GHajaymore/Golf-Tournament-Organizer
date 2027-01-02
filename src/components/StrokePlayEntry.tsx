"use client";
import { roundFigureLabel } from "@/lib/domain/handicap-label";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "@/components/RoomLink";
import { CardPhotoReader } from "@/components/CardPhotoReader";
import { HoleByHoleCard } from "@/components/HoleByHoleCard";
import { ScorecardTable, type CardBrand } from "@/components/ScorecardTable";
import {
  computeStrokeCard,
  toParText,
  stablefordPointsForHole,
  modifiedStablefordForHole,
} from "@/lib/domain/stroke";
import { parseStrokesTranscript, strokesStop } from "@/lib/domain/spoken-figures";
import { cardTotals, TOTAL_LABEL, type CardTotal } from "@/lib/domain/card-totals";
import { CERTIFIED_CARD_REFUSAL, isCardLocked, LOCKED_CARD_REFUSAL, type CertificateSays } from "@/lib/domain/card-approval";
import { DESK_CERTIFIED_SINCE, DESK_CHANGES_CERTIFIED, reopenCardQuestion } from "@/lib/domain/card-review";
import { cardsAtTheClub, visibleSaveNote, lockedSaveNote, type SavedNote } from "@/lib/domain/save-note";
import { reopenScorecard, saveScorecard, saveScorecards } from "@/app/actions/tournament";
import { EntryRoom } from "@/components/entry/EntryRoom";
import { useJustChanged } from "@/components/room/useJustChanged";
import { inWords } from "@/lib/press-in-words";
import { CardConflict } from "@/components/CardConflict";
import { usePageIsLive } from "@/components/usePageIsLive";
import { usePickedBeforeLive } from "@/components/usePickedBeforeLive";
import { bringIntoView } from "@/lib/bring-into-view";
import { DeskCertifiedCard } from "@/components/DeskCertifiedCard";
import { cardGrossTotal } from "@/lib/domain/card-gross";
import { ChangedOnCards } from "@/components/ChangedHole";
import { askedAbout, sameHole, twoAnswers } from "@/lib/domain/card-write";
import { cardStoppedWords, micPressed, micStoppedWords, NOTHING_PUT_IN, spokenOver, spokenShutWords, type ShutToSpeech, type StoppedBy } from "@/lib/domain/spoken-holes";
import { SpokenLeft, useSpokenLeft } from "./SpokenLeft";
import { cardPickUps, pickUpFigure } from "@/lib/domain/card-points";
import { pointsTableOf } from "@/lib/domain/points-table";
import { figureOf, figuresOf, holedIn, holeWords, keptCard, marksOf, pickedUpAt, type KeptHole } from "@/lib/domain/phone-card";
import { cardCame, cardChosen, cardGoes, firstDrawn, foundHere, orderOnCard, theirsChosen, type CardOnSave, type SaveAnswer, type SaveGone } from "@/lib/domain/card-saves";
import { holesNamed } from "@/lib/domain/hole-number";
import { pressesOnACard, type PressesOnACard } from "@/lib/domain/page-presses";
import type { OrderAnswer } from "@/lib/domain/save-order";
import { cardToSend, clubNow, notOkAnswer, thrownAnswer } from "@/lib/domain/club-card";
import { clubSinceWords, notPutBackWords, notSavedWords, putBack, saidAtTheDesk } from "@/lib/domain/kept-typing";
import { noSignal, NO_SIGNAL_WORDS } from "@/lib/domain/pending-card";
import { drawSaidInOnePress } from "@/lib/domain/draw-said-in-one-press";
import { goneRoundKey, isRoundGoneAnswer, ROUND_GONE_EVENT, type GoneRound } from "@/lib/domain/round-gone";
import { reasonsNotSaved, scoreRefusalWords } from "@/lib/domain/score-refusal";
import { useKeptTyping } from "./useKeptTyping";
import { useSaidOverCards } from "./useSaidOver";
import { NotSavedYet } from "./NotSavedYet";
import { Icon } from "./Icon";
import { MicNote } from "./MicNote";
import { useSaveBeforeLeaving } from "./useSaveBeforeLeaving";
import { startDictation, type Dictation } from "@/lib/dictation";

interface StrokePlayer {
  id: string;
  name: string;
  handicap: number;
  handicapType?: string | null;
  handicapSource?: string | null;
  /**
   * Which set of tees this player is on, for the head of their card.
   *
   * Per player and not per screen, because a field can be mixed: a club
   * championship runs championship, seniors and ladies off three sets, set
   * once on each FLIGHT. Resolved on the server through the tee policy so
   * the name here is the one the shots below were computed from.
   */
  tee?: { name: string; rated: boolean } | null;
  /**
   * Marked out for this round of a weekly league.
   *
   * The picker listed the whole season roster, so a Tuesday where four of
   * six were in offered six names in one flat list with nothing to tell them
   * apart — and the FIRST of them, whoever the sort happened to put there,
   * was selected before the organizer looked. A card entered against an
   * absentee reaches the week sheet and the season standings.
   *
   * Marked rather than removed, deliberately. Somebody who turned up
   * unannounced played, and a screen that refuses to record their card is
   * wrong about the round in the more damaging direction.
   */
  absent?: boolean;
}

/**
 * The line under the card: the nines, then how many holes are in.
 *
 * Only an eighteen-hole round has a front and a back. `front` and `back` split
 * the ROUND's own holes at the ninth, so a nine-hole round read "Front 40 ·
 * Back —" — half a card apparently missing, walked on a casual nine on
 * 2026-09-27 — and a round of the BACK nine would have called its own total
 * "Front". The gross is printed just above, so a nine needs only the count.
 */
export function progressLine(card: { front: number; back: number; played: number }, holes: number): string {
  const count = `${card.played}/${holes} holes`;
  if (holes <= 9) return count;
  return `Front ${card.front || "—"} · Back ${card.back || "—"} · ${count}`;
}

/** Said of an approved card with scores typed on it: never sent, and the way to change it, in the words the Save note uses. */
const APPROVED_NOT_SENT = "the card is already approved, so it was not changed. An organizer can reopen it below to correct it.";

const TAP_THE_MIC = "Tap the mic and read scores in order, e.g. “four, par, birdie, six”.";

export function StrokePlayEntry({
  players,
  pars,
  yards,
  strokeIndex,
  holes,
  stageId,
  cardsByPlayer,
  writeNoByPlayer,
  cardStatus = {},
  teeGroups = [],
  shotsByPlayer = {},
  playsOff = {},
  cardScanAvailable = true,
  photoFolded = false,
  isStaff = false,
  brand,
  scoringBasis = "both",
  format = "",
  courseName = "",
  venueIsHome = false,
  firstHole = 1,
  casual = false,
  meId,
  readOnlyBecause = "",
  roundOver = false,
  asked = null,
  lastPlayer,
  room = null,
}: {
  /** The card in the new look (`EntryRoom`), with the line over the name and whether an approved card may be reopened from it; null is the screen as it was. */
  room?: { kicker: string; isAdmin: boolean } | null;
  /** The player somebody chose on this screen, kept by it while another round or the matches are open. */
  lastPlayer?: { current: string };
  /** The card asked for from the notice above the cards (`ScoresNotTakenNotice`): opened once for each press (`turn`). */
  asked?: { playerId: string; turn: number } | null;
  /** The round is closed (`skinsRoundClosed`): a blank hole then scores as the board scores it (`blankHolePoints`). */
  roundOver?: boolean;
  /**
   * THE TOURNAMENT IS COMPLETED (WA-7): the sentence that says why the card cannot be changed, "" while it can. Everything
   * under the player picker is drawn in a disabled fieldset, so the picker still lets a reader look at every card.
   */
  readOnlyBecause?: string;
  /** What each player plays off in THIS round, whole (the round's frozen figure); absent where a side shares one ball. */
  playsOff?: Record<string, number>;
  /**
   * A CASUAL ROUND'S CARD (Ajay, 2026-10-06: "just one screen including score
   * entry for the foursome"). Hole by hole for everybody on it, the mic beside
   * the hole, and no Save button to forget: every card changed on this phone
   * is sent a moment after the tap. The full card is one tap away. No picker,
   * no group select and no photo reader — one group, no desk.
   */
  casual?: boolean;
  /** The person holding the phone, for the mic's "me". See `HoleByHoleCard`. */
  meId?: string;
  /** The course's number for the first hole on the round's card — 10 on a back nine. */
  firstHole?: number;
  players: StrokePlayer[];
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  holes: number;
  stageId: string;
  /** Each player's card as stored: every hole's figure with what was said of it (`KeptHole`). */
  cardsByPlayer: Record<string, KeptHole[]>;
  /** The club's write number of each card drawn (`domain/save-order.ts`); a player with no card yet has none in it, which is 0. Absent: the page was not told them. */
  writeNoByPlayer?: Record<string, number>;
  /** Where each card is between "written down" and "accepted". An approved
   *  card is the committee's, and `saveScorecard` refuses to write one — so
   *  the screen has to know before it offers, rather than after it fails. */
  cardStatus?: Record<string, string>;
  /** False when this club's plan doesn't include reading a card from a
   *  photo. Passed down so the control renders locked rather than vanishing. */
  cardScanAvailable?: boolean;
  /**
   * A PLAYER's screen (Ajay, 2026-10-06): voice entry stays on the main
   * screen and reading a card from a photo goes behind an extender — players
   * score on the course, and a photographed card is the desk's job. Staff
   * keep it open, since reading returned cards is what they are there to do.
   */
  photoFolded?: boolean;
  /** Staff are at it: a card the club cleared since is not said to be theirs (`saidAtTheDesk`). */
  isStaff?: boolean;
  /** The round's tee sheet: who is sharing a card with whom. Empty when no
   *  sheet has been drawn, in which case entry falls back to one player. */
  teeGroups?: Array<{ name: string; time: string; playerIds: string[] }>;
  /** Handicap strokes per hole, per player, from the real course-handicap
   *  allocation on the server. Absent for an event with no tee ratings. */
  shotsByPlayer?: Record<string, number[]>;
  /** The club's mark, for the head of the card. The grid below is ONE player's
   *  card — the picker above chooses whose — so this is one badge on one card,
   *  the same as the player holds on their phone. The hole-by-hole view is a
   *  group of cards at once and deliberately carries no mark: four logos down
   *  a phone screen is clutter, not a scorecard. */
  brand?: CardBrand | null;
  /** How this round is scored — gross | net | both | stableford. Decides
   *  which totals the card reports. Defaults to "both", which is the three
   *  figures a caller that says nothing used to get. */
  scoringBasis?: string;
  /** The round's format. Wins over `scoringBasis` where the two contradict
   *  each other — a Stableford is won on points whatever the basis says. */
  format?: string;
  /** The course this round is played on. A scorecard is the COURSE's card,
   *  so this heads it — see `cardHeading`. */
  courseName?: string;
  /** Whether that course is the club's own. */
  venueIsHome?: boolean;
}) {
  /**
   * The card opens on somebody who was actually there.
   *
   * It opened on `players[0]` — the first of the season roster, absent or not
   * — so on a league week the pre-selected player could be one of the people
   * who told the club they could not make it. The first keystroke then lands
   * on the wrong card, and nothing on the screen said so.
   *
   * Nor does it go back to the first of them once somebody was chosen (1 Jan 2027): another round keeps him, and where he is not in
   * it nobody is chosen.
   */
  const presentPlayers = players.filter((p) => !p.absent);
  const absentPlayers = players.filter((p) => p.absent);
  const [playerId, setPlayerId] = useState(() => {
    const last = lastPlayer?.current;
    return last ? (presentPlayers.find((p) => p.id === last)?.id ?? "") : (presentPlayers[0]?.id ?? players[0]?.id ?? "");
  });
  const choose = (id: string) => {
    if (lastPlayer) lastPlayer.current = id;
    setPlayerId(id);
  };
  const picker = usePickedBeforeLive(playerId, choose, (id) => players.some((p) => p.id === id));
  const live = usePageIsLive();
  const [cards, setCards] = useState<Record<string, KeptHole[]>>(() => {
    const init: Record<string, KeptHole[]> = {};
    for (const p of players) init[p.id] = cardsByPlayer[p.id] ?? new Array(holes).fill(null);
    return init;
  });
  /**
   * Hole-at-a-time or the whole grid.
   *
   * Server-rendered as the grid and switched on mount, rather than read from
   * `window` in the initialiser: this is a client component, so it renders on
   * the server too, and touching `window` there is a hydration mismatch. The
   * cost is one re-render on a phone; the alternative is a console error and a
   * tree React re-creates from scratch.
   */
  // A casual round opens on the hole at every width — it is scored on the
  // course, and the same answer on server and client needs no effect.
  const [view, setView] = useState<"hole" | "card">(casual ? "hole" : "card");
  // Before it is drawn: the boxes wake as this page comes alive, and on a phone never as the full card.
  useLayoutEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setView("hole");
  }, []);

  /**
   * Which tee group is being scored — the card, not the player.
   *
   * Defaults to the group containing the selected player, so arriving from
   * anywhere that already picked a player lands on the right card. `-1` means
   * "just this player", which is the only option when no sheet has been drawn
   * and the right one for a player posting their own round.
   */
  // A casual round's one group from the first render, so the card does not
  // open on one player and then jump to four.
  const [groupIdx, setGroupIdx] = useState(casual && teeGroups.length > 0 ? 0 : -1);
  useEffect(() => {
    const i = teeGroups.findIndex((g) => g.playerIds.includes(playerId));
    // In no group, the pad is this player's alone: left on the last group, the name over it and the scores under it were different people's.
    if (i !== -1 || !casual) setGroupIdx(i);
    // Only when the player changes: re-running on teeGroups identity would
    // fight an organizer who has deliberately switched to another group.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerId]);
  /** The card asked for from the notice above: chosen, and brought into view with the picker that says whose it is. */
  useEffect(() => {
    if (!asked) return;
    choose(asked.playerId);
    const group = teeGroups.findIndex((g) => g.playerIds.includes(asked.playerId));
    if (group !== -1 || !casual) setGroupIdx(group);
    document.getElementById(`${stageId}-entry-player`)?.focus();
    // Once for each press: a page drawn again with the same press is not another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked?.turn]);

  /**
   * THE CARD AS THE SERVER LAST HELD IT, per player (6 Dec 2026), and that card's own numbered saves (`CardOnSave`).
   *
   * Every save names what it read, so the server writes only what this screen changed and
   * only where the stored hole is still the one read here — a hole a phone saved
   * in between survives (`writeWhatChanged`). Moves on with each answer: after a
   * save to what the server now holds, after a choice to the card chosen.
   */
  const cardSaves = useRef<Record<string, CardOnSave<KeptHole>>>(
    Object.fromEntries(players.map((p) => [p.id, firstDrawn<KeptHole>(Array.from({ length: holes }, (_, i) => cardsByPlayer[p.id]?.[i] ?? null))])),
  );
  const savesOf = (id: string): CardOnSave<KeptHole> => cardSaves.current[id] ?? firstDrawn<KeptHole>(new Array(holes).fill(null));
  /** One card against the club's: what a save names as read, and the holes still to go. */
  const toSend = (id: string, card: readonly KeptHole[]) => cardToSend<KeptHole>(card, savesOf(id).club);
  /** THE PRESSES ON EACH CARD, in their order (24 Dec 2026), from the number the club said with it: every save says which is the last. */
  const drawnWith = (writeNo: number | undefined) => pressesOnACard<KeptHole>({ holes, writeNo, same: (a, b) => sameHole(a, b) });
  const [presses] = useState(() => new Map<string, PressesOnACard<KeptHole>>(players.map((p) => [p.id, drawnWith(writeNoByPlayer && (p.id in writeNoByPlayer ? writeNoByPlayer[p.id] : 0))])));
  const pressesOf = (id: string): PressesOnACard<KeptHole> => {
    const theirs = presses.get(id) ?? drawnWith(undefined);
    presses.set(id, theirs);
    return theirs;
  };
  // After every drawing of this screen: what came in on a card is there to be read from now.
  useLayoutEffect(() => presses.forEach((theirs) => theirs.onScreen()));
  /** The presses here that are not on the card, each until that hole is pressed again. */
  const changedSince = useSaidOverCards((id) => cards[id] ?? []);
  /** What was said and is not on a card: until that hole is pressed, or reads it (`spoken-holes.ts`). */
  const spoken = useSpokenLeft((id) => cards[id] ?? []);
  /**
   * THE CARDS WITH TWO SCORES FOR ONE HOLE, asked about one after the other (20 Dec 2026): whose card, and what the server
   * holds now. Nothing was written. There was room for one, so the second card refused in a save took the place of the first.
   */
  type Question = { id: string; theirs: KeptHole[]; /** The holes the club named, by index. */ disputed: number[]; /** The card is certified and the desk is asked before it is changed; "since": it was certified after this page read it. */ certified?: "since" | "known" };
  const [conflicts, setConflicts] = useState<Question[]>([]);
  /** The cards the club has said here are certified, since the page was drawn. */
  const heardCertified = useRef(new Set<string>());
  /**
   * Per card, the score the club holds under one put back as typed (`clubSinceWords`). It stands until the club has the card, its
   * own is taken in here, or the person chooses: a save that was lost or refused has settled nothing, and Clear scores would take it.
   */
  const [clubSince, setClubSince] = useState<Record<string, string>>({});
  const settled = (id: string) => setClubSince((said) => (said[id] ? { ...said, [id]: "" } : said));
  const noQuestion = (id: string) => {
    setConflicts((asked) => asked.filter((c) => c.id !== id));
    settled(id);
  };
  const askWhich = (id: string, theirs: KeptHole[], disputed: number[], certified?: Question["certified"]) => {
    const question: Question = { id, theirs, disputed, certified };
    setConflicts((asked) => (asked.some((c) => c.id === id) ? asked.map((c) => (c.id === id ? question : c)) : [...asked, question]));
  };
  /** The cards as they are on screen now, for a send that outlives the render it began in. */
  const latestCards = useRef(cards);
  useEffect(() => {
    latestCards.current = cards;
  }, [cards]);
  /**
   * WHAT THIS SCREEN HAS READ AND WHAT IT SHOWS MOVE TOGETHER, here and nowhere else (13 Dec 2026). A send takes the two
   * at one moment. When the read moved first, and the phone was locked before the screen had drawn the rest, the card
   * still waiting to go was sent as if its blank over another phone's hole had been chosen, and wiped it.
   *
   * `chosen`: the club's card goes on the screen, and these are the holes the person has just answered about. Null: it does not (a
   * copy found here, or an answer that moves nothing), so nobody has been shown anything new.
   */
  const readAndShow = (id: string, read: CardOnSave<KeptHole>, show: (now: KeptHole[]) => KeptHole[], chosen: readonly number[] | null) => {
    cardSaves.current[id] = read;
    const shown = (cards: Record<string, KeptHole[]>) => {
      const next = show(cards[id] ?? []);
      // Nothing new to show: the same state, so nothing redraws and "Saved." stays true.
      return JSON.stringify(next) === JSON.stringify(cards[id] ?? []) ? cards : { ...cards, [id]: next };
    };
    const before = latestCards.current[id] ?? [];
    latestCards.current = shown(latestCards.current);
    if (chosen) pressesOf(id).drawnOver(before, latestCards.current[id] ?? [], chosen);
    setCards(shown);
  };
  /**
   * The answer to one save, for the card it was asked about: what that card knows, and what the screen shows of it
   * (`cardCame`). `then`: what is to be done next. `noted`: the card a "Saved." would be true of. `res`: what the club said of the
   * order of the presses, where it answered. Answers with the holes still to be asked about, which are not always all it named.
   */
  const came = (id: string, save: SaveGone<KeptHole>, answer: SaveAnswer<KeptHole>, res: OrderAnswer = {}) => {
    const { writeNo } = res;
    const named = holesNamed(res.disputed, holes);
    const theirs = answer.is === "taken" ? undefined : answer.theirs;
    const readStill = (hole: number) => theirs !== undefined && sameHole(save.read[hole] ?? null, theirs[hole] ?? null);
    const disputed =
      save.n < savesOf(id).answered
        ? named
        : pressesOf(id).answered(save.from, answer.is === "taken" ? { taken: true, writeNo } : { taken: false, writeNo, ...(named.length > 0 ? { disputed: named } : {}), readStill });
    const said: SaveAnswer<KeptHole> = answer.is === "taken" ? { ...answer, notIn: holesNamed(res.notIn, holes) } : { ...answer, disputed };
    const { card, show, then, over } = cardCame<KeptHole>(savesOf(id), save, said, latestCards.current[id] ?? [...save.sent]);
    readAndShow(id, card, show, then === "saved" || then === "again" ? [] : null);
    changedSince.add(id, over);
    if (then === "again") settled(id);
    return { then, disputed, noted: answer.is === "taken" ? show(save.sent) : (latestCards.current[id] ?? [...save.sent]) };
  };

  /**
   * WHAT IS TYPED AND NOT SAVED STAYS ON THIS DEVICE (`useKeptTyping`), and is back on the card after a reload. A card the
   * club has finished with is not put back over: its scores are said instead. Over a score the club changed since, that one is said.
   */
  const [notPutBack, setNotPutBack] = useState("");
  /** Every name told here: somebody withdrawn at another desk is still said by his. */
  const names = useRef(new Map<string, string>());
  players.forEach((p) => names.current.set(p.id, p.name));
  const nameOf = (id: string) => names.current.get(id) ?? "A card";
  /** The scores typed here that a final card does not take, each one said: found on a reload, or refused by a Save (20 Dec 2026). */
  const finalWords = (id: string, typed: { holes: readonly number[]; cells: readonly KeptHole[] }) =>
    notPutBackWords(nameOf(id), typed.holes, typed.cells.map(holeWords), firstHole, "The card is final, so the club’s is shown.");
  const { notSaved, kept: keptHere, keepNow } = useKeptTyping<KeptHole>({
    stageId,
    ids: players.map((p) => p.id),
    cards: players.map((p) => ({ id: p.id, now: cards[p.id] ?? [], ...savesOf(p.id).club, from: () => orderOnCard<KeptHole>(savesOf(p.id), pressesOf(p.id), cards[p.id] ?? []) })),
    found: (copies) => {
      const said: string[] = [];
      for (const { id, kept } of copies) {
        const club = savesOf(id).club.read;
        const back = putBack(kept, club, holes);
        if (!back) continue;
        if (readOnlyBecause || isCardLocked(cardStatus[id] ?? "")) {
          if (back.holes.length > 0) said.push(finalWords(id, back));
          continue;
        }
        readAndShow(id, foundHere<KeptHole>(savesOf(id), { ...back, unheard: kept.unheard ?? null }), () => back.cells, null);
        // Its presses are this card's from here, exactly as they were made. A copy that says none goes with none.
        pressesOf(id).takeUp(kept.from, kept.cells);
        const since = clubSinceWords(nameOf(id), back, club, firstHole);
        if (since) setClubSince((said) => ({ ...said, [id]: since }));
      }
      if (said.length > 0) setNotPutBack(said.join(" "));
    },
  });
  /** A save goes: what it carries, its number, and what it NAMES as read: with an order, what the person had seen (`readAsSeen`). */
  const going = (id: string, sent: KeptHole[]): { save: SaveGone<KeptHole>; named: KeptHole[] } => {
    const { card, save } = cardGoes<KeptHole>(savesOf(id), sent, orderOnCard<KeptHole>(savesOf(id), pressesOf(id), sent));
    cardSaves.current[id] = card;
    keepNow({ id, now: sent, ...card.club, from: () => save.from });
    return { save, named: save.from ? pressesOf(id).readAsSeen(save.read) : save.read };
  };

  const [listening, setListening] = useState(false);
  const [listenHint, setListenHint] = useState(TAP_THE_MIC);
  const recognitionRef = useRef<Dictation | null>(null);
  /** The card being spoken for; null once nothing heard may go in. */
  const speech = useRef<{ id: string } | null>(null);
  /** A score put in by hand on that card: nothing heard goes in, what a browser hands over after it was stopped included. */
  const dropSpeech = (id: string, by: StoppedBy) => {
    if (speech.current?.id !== id) return;
    speech.current = null;
    recognitionRef.current?.stop();
    setListening(false);
    setListenHint(micStoppedWords(by));
  };
  // The screen was left: what is heard after that goes nowhere.
  useEffect(
    () => () => {
      speech.current = null;
      recognitionRef.current?.stop();
    },
    [],
  );
  /** The cards as they are NOW: the microphone answers seconds after it was pressed, and a score may go in meanwhile. */
  const cardsNow = useRef(cards);
  cardsNow.current = cards;
  const [pending, startTransition] = useTransition();
  /**
   * "SAVED." HAS TO BELONG TO THE CARD IT IS SITTING UNDER.
   *
   * It was a plain string, set when a save returned and never cleared again —
   * not when the scorer picked a different player, not when they typed another
   * score. It renders inside the footer line, immediately after
   * "18/18 holes", which is exactly where somebody reads "this card is in".
   *
   * The sequence is the ordinary one for a fourball, and it loses a round.
   * Save the first player. Pick the second. Type their eighteen holes. The
   * footer now reads "Front 37 · Back 37 · 18/18 holes · Saved." over a card
   * the server has never seen — this screen holds a partial card on the device
   * under `scoreEntryWindow: "after"` and the note was left over from the
   * previous player. Walk away and that round is gone.
   *
   * Found exactly that way on 2026-09-11, walking a two-player round: the
   * second card read Saved, and the database had one scorecard.
   *
   * So it is DERIVED rather than cleared. The note remembers the cards it was
   * about and which player was on screen, and it is rendered only while both
   * still match — any edit to any card, and any change of player, and it is
   * simply no longer true, with nothing to remember to reset. There are five
   * places that mutate `cards`; a sixth added later is covered by this without
   * knowing the rule exists.
   */
  const [saved, setSaved] = useState<SavedNote | null>(null);
  /**
   * THE CLUB SAID THIS ROUND WAS DELETED (`round-gone.ts`; Golf Product Lead, 22 Dec 2026): final. Nothing is sent again,
   * nothing is called Saved, and the card goes to the phone's own keeping (`RoundGoneOnPhone`), which shows it until Done.
   * A ref as well as state: a send already queued behind the one that was answered asks it before it goes.
   */
  const [gone, setGone] = useState(false);
  const goneRef = useRef(false);

  /**
   * THE CARDS THE CLUB DID NOT TAKE, each with its player and the reason (20 Dec 2026), beside the Save button. Not part of the
   * note above, which goes with the next tap or the next player chosen: somebody else on the screen does not make a refused
   * card saved. A reason stands while that card has something not saved, and the next Save answers it. One whose card has
   * nothing left to send (`stays`: it went back to what the club holds) stands until that Save.
   * `certified`: a player's own certified card, which is opened on My card and not here.
   */
  const [refusals, setRefusals] = useState<{ id: string; why: string; stays: boolean; certified?: boolean }[]>([]);
  const refusalsNow = refusals.filter((r) => r.stays || notSaved.some((c) => c.id === r.id));
  /** Reopened on this page: whatever was said of the approved card is over, and Save sends it again. */
  const statusBefore = useRef(cardStatus);
  useEffect(() => {
    const before = statusBefore.current;
    statusBefore.current = cardStatus;
    const reopened = Object.keys(before).filter((id) => isCardLocked(before[id] ?? "") && !isCardLocked(cardStatus[id] ?? ""));
    if (reopened.length > 0) setRefusals((said) => said.filter((r) => !reopened.includes(r.id)));
  }, [cardStatus]);
  /** Approved, as the page was drawn or as the club has just answered: Save cannot change it, so nobody is told to press it. */
  const approved = (id: string) => isCardLocked(cardStatus[id] ?? "") || refusalsNow.some((r) => r.id === id && r.why === LOCKED_CARD_REFUSAL);

  /**
   * Whether a spoken score may go on a card, as of now: the speech ends seconds after the press. Speech never opens the question a
   * certified card is changed by (`DeskCertifiedCard`): that takes a hand. Nobody certifies a casual card.
   */
  const shutAs = (id: string): ShutToSpeech =>
    casual ? "" : approved(id) ? "approved" : cardStatus[id] === "certified" || conflicts.some((c) => c.id === id && c.certified) || refusalsNow.some((r) => r.id === id && r.certified) ? "certified" : "";
  const shutNow = useRef(shutAs);
  shutNow.current = shutAs;

  /**
   * AN APPROVED CARD OPENS TO BE READ, in the new look: no keys, and the organizer's "Reopen this card". Not while anything typed here is
   * not saved: what is on the screen is then not the approved card, and Save is still needed. Nor while a GROUP is scored: the others
   * keep their pad, and the approved card's own tile is shut instead (`signed`, in `cardPlayers`).
   */
  const scoresAGroup = view === "hole" && (teeGroups[groupIdx]?.playerIds.length ?? 0) > 1;
  const readsOnly = !!room && !scoresAGroup && isCardLocked(cardStatus[playerId] ?? "") && notSaved.length === 0;
  /** The card "Reopen this card" was pressed on and not yet answered, and why the last yes was refused. */
  const [reopening, setReopening] = useState("");
  const [notReopened, setNotReopened] = useState<{ id: string; why: string } | null>(null);
  const asksReopen = readsOnly && reopening === playerId;
  const footWaits = useJustChanged(`${readsOnly} ${asksReopen}`);

  // Still true? `visibleSaveNote` carries the whole reason.
  const saveNote = visibleSaveNote(saved, JSON.stringify(cards), playerId);
  // "Saved." is not said while a card on this screen is not: the rest of the note is (what the save did to a knockout's draw).
  const saidNote = notSaved.length > 0 && saveNote.startsWith("Saved.") ? saveNote.slice("Saved.".length).trim() : saveNote;

  const player = players.find((p) => p.id === playerId);
  // An approved card is drawn as the club holds it: this screen's own copy may be from before its last holes and its approval.
  const drawnFrom = readsOnly ? cardsByPlayer : cards;
  const kept = useMemo<KeptHole[]>(() => drawnFrom[playerId] ?? new Array(holes).fill(null), [drawnFrom, playerId, holes]);
  const strokes = useMemo(() => figuresOf(kept), [kept]);
  /** The table this round is won on, or null: what the points are counted by, and whether a hole may be picked up. */
  const table = pointsTableOf(scoringBasis, format);
  const shotsOf = (id: string) => Array.from({ length: holes }, (_, i) => shotsByPlayer[id]?.[i] ?? 0);
  const pickedUpOn = (id: string) => cardPickUps((id === playerId ? drawnFrom : cards)[id] ?? [], table);
  /** Somebody gave this hole its score, by whichever way in: numbered here, in the handler of the press. */
  const pressed = (id: string, hole: number, value: KeptHole) => {
    pressesOf(id).pressed(hole, value);
    changedSince.pressed(id, hole);
  };
  /** One hole of one card, as the person at the desk put it. By hand, it ends the microphone of that card. */
  const keepHole = (id: string, hole: number, value: KeptHole, bySpeech = false) => {
    if (!bySpeech) dropSpeech(id, "hand");
    spoken.pressed(id, hole);
    pressed(id, hole, value);
    setCards((prev) => {
      const next = [...(prev[id] ?? new Array(holes).fill(null))];
      next[hole] = value;
      return { ...prev, [id]: next };
    });
  };
  /** Picked up, marked or taken back, with the figure the phones record (`pickUpFigure`). No par on the card: nothing. */
  const pickUp = (id: string, hole: number, on: boolean) => {
    const figure = pickUpFigure(pars, shotsOf(id), hole, holes);
    if (on && figure === null) return;
    keepHole(id, hole, on ? pickedUpAt(figure) : null);
  };
  /**
   * The totals are built from what the ROUND allocated, not from an index.
   *
   * `shotsByPlayer` is the server-resolved Playing Handicap, hole by hole — the
   * same numbers this screen prints as dots beside each hole. The totals were
   * computed separately from `player.handicap`, the raw Handicap Index, so the
   * net and the Stableford points disagreed with the dots directly above them:
   * three to five strokes at a rated club, and one stroke at minimum anywhere,
   * because Stroke Play carries a 95% allowance and needs no ratings to
   * diverge. A committee override made it worse still.
   *
   * `PlayerCard.tsx` was fixed this way already, and its comment names this
   * defect by location. This is that fix, on the screen it points at.
   *
   * And a Modified Stableford round is scored on the Modified table. It was
   * shown standard points, labelled "Stableford" and displayed first, so two
   * eagles and sixteen pars read 40 on the card and 10 on the board.
   */
  const card = useMemo(
    () =>
      computeStrokeCard(strokes, pars, player?.handicap ?? 0, strokeIndex, {
        shotsPerHole: shotsByPlayer[playerId],
        pointsForHole: table === "modified" ? modifiedStablefordForHole : stablefordPointsForHole,
        // A pick-up, and a blank on a closed round, as the board counts them.
        unholed: { table, over: roundOver, holes, pickedUp: cardPickUps(kept, table) },
      }),
    [kept, strokes, pars, strokeIndex, player, shotsByPlayer, playerId, table, roundOver, holes],
  );

  /**
   * Who is on the card being scored.
   *
   * Kept in tee-sheet order rather than field order — that is the order the
   * scorer reads names off the paper sheet, and matching it is the difference
   * between checking and searching. Ids the sheet lists but the field no longer
   * has (a withdrawal after the draw) are dropped rather than rendered blank.
   */
  const cardPlayers = useMemo(() => {
    const group = groupIdx >= 0 ? teeGroups[groupIdx] : null;
    const chosen = group
      ? group.playerIds
          .map((id) => players.find((p) => p.id === id))
          .filter((p): p is StrokePlayer => !!p)
      : players.filter((p) => p.id === playerId);
    return chosen.map((p) => ({
      id: p.id,
      name: p.name,
      shotsOn: (hole: number) => shotsByPlayer[p.id]?.[hole] ?? 0,
      signed: !!room && chosen.length > 1 && isCardLocked(cardStatus[p.id] ?? ""),
    }));
  }, [groupIdx, teeGroups, players, playerId, shotsByPlayer, room, cardStatus]);

  /**
   * Saves the cards that actually have scores on them.
   *
   * Two ways to get this wrong, and they pull in opposite directions. Saving
   * only the selected player drops the other three rounds the scorer just
   * entered, with a confirmation that said it worked. Saving everyone on the
   * tee sheet writes an empty card for each player who has not reported —
   * which is worse, because an empty card is not nothing: it marks a player as
   * having returned a round, and the approval step then has something to
   * approve that nobody wrote.
   *
   * So: a card is saved when it has at least one score on it. Scoring is
   * allowed to be partial — one player in a fourball entering their own round
   * is a normal thing to do, not an incomplete version of a group entry.
   *
   * AND EVERY OTHER CARD WITH SOMETHING TYPED AND NOT SENT GOES TOO, whoever is on the screen (20 Dec 2026). The line under
   * the card named Ann and said to press Save; with Bob chosen, Save sent Bob's and said "Saved." and Ann's scores never left
   * the device. A card off the screen with nothing waiting is never sent, so this writes no empty card.
   *
   * `only`: the answer to "which score do you keep" sends the card it was asked about, and no other.
   */
  const storedCards = useRef<Record<string, KeptHole[]>>({ ...cardsByPlayer });
  /**
   * One card, saved on its own account: `why` is "" where the club has it, and `after` is the card that is true of. A save
   * refused over nothing but this screen's own earlier score goes once more here, never a second time (`cardCame`).
   * `certificate`: "change", for the one card whose question the desk has just answered (`DeskCertifiedCard`). No other save says it.
   */
  const saveOne = async (id: string, sent: KeptHole[], certificate?: CertificateSays, goneAgain = false): Promise<{ why: string; after: KeptHole[]; /** What it did to a knockout's draw, where the club has it. */ said?: string; certified?: boolean }> => {
    const { save, named } = going(id, sent);
    try {
      // What was said of each hole goes beside its figure, for the card sent and the card read (A063).
      const res = await saveScorecard(stageId, id, figuresOf(sent), undefined, figuresOf(named), { pickUps: marksOf(sent), readPickUps: marksOf(named), ...(save.from ? { from: save.from } : {}), ...(certificate ? { certificate } : {}) });
      if (!res.ok && res.certified) {
        // Nothing was written, and what was typed stays typed and waits. The desk is asked; a player opens their card on My card.
        const { disputed } = came(id, save, { is: "refused" }, res);
        const held = keptCard(res.conflict.strokes, res.conflict.pickUps, holes);
        storedCards.current[id] = held;
        if (!isStaff) return { why: CERTIFIED_CARD_REFUSAL, after: sent, certified: true };
        const known = cardStatus[id] === "certified" || heardCertified.current.has(id);
        heardCertified.current.add(id);
        askWhich(id, held, disputed, known ? "known" : "since");
        return { why: known ? DESK_CHANGES_CERTIFIED : DESK_CERTIFIED_SINCE, after: sent };
      }
      if (!res.ok && res.refused) {
        // Nothing to choose between (no course chosen for the round): the words, and what was typed stays typed and still waits.
        came(id, save, { is: "refused" }, res);
        return { why: res.refused, after: sent };
      }
      const held = res.ok ? keptCard(res.stored, res.storedPickUps, holes) : keptCard(res.conflict.strokes, res.conflict.pickUps, holes);
      const said = res.ok ? res.said : undefined;
      const { then, noted, disputed } = came(id, save, res.ok ? { is: "taken", stored: held } : { is: "refused", theirs: held }, res);
      // What the record holds now: where a later Locked refusal puts this card back to.
      storedCards.current[id] = held;
      if (then === "again" && !goneAgain) return saveOne(id, noted, certificate, true);
      if (then === "saved") {
        noQuestion(id);
        return { why: "", after: noted, said };
      }
      // Said where the press was: both cards go in front of the person.
      if (then === "ask") askWhich(id, held, disputed);
      return { why: saidAtTheDesk(res, (res.ok ? "" : res.conflict.words) || "This card was changed elsewhere.", isStaff), after: sent, said };
    } catch (err) {
      // A REFUSED CARD GOES BACK TO WHAT THE RECORD HOLDS (WA-7): the typed strokes must not stay on screen under a refusal.
      // Only a LOCK refusal: a stroke the boundary refuses keeps what was typed, so it can be fixed.
      const refusal = scoreRefusalWords(err);
      const locked = refusal.startsWith("Locked because");
      came(id, save, locked ? { is: "refused" } : thrownAnswer(err));
      const why = noSignal(err) ? NO_SIGNAL_WORDS : refusal || "It didn't save — try again.";
      if (!locked) return { why, after: sent };
      const back = storedCards.current[id] ?? new Array(holes).fill(null);
      // Every waiting card goes in one press, so this may be a card nobody is looking at, and going back takes its copy off the
      // device. What is lost is said, typing done while the save was out with it, and stays said: the next Save ends the reason.
      const now = latestCards.current[id] ?? sent;
      const { read, unheard } = savesOf(id).club;
      const typed = putBack<KeptHole>({ cells: now, read: [...read], unheard }, back, holes);
      // None lost: a hole put back over an answer never heard. The card shows the club's last word, and still waits.
      const words = typed && typed.holes.length > 0 ? finalWords(id, typed) : "";
      setNotPutBack((said) => (said.includes(words) ? said : [said, words].filter(Boolean).join(" ")));
      readAndShow(id, { ...savesOf(id), club: clubNow<KeptHole>(savesOf(id).club, back) }, () => back, []);
      settled(id);
      // The reason is about the card as it now stands: kept about the typed one, it was hidden the moment the card went back.
      return { why, after: back };
    }
  };
  const saveCards = (cards: Record<string, KeptHole[]>, only?: string, certificate?: CertificateSays) =>
    startTransition(async () => {
      const onScreen = view === "hole" ? cardPlayers.map((p) => p.id) : [playerId];
      // A card cleared here still has its clearing to save: the club holds the scores.
      const waits = (id: string) => toSend(id, cards[id] ?? []).waits.length > 0;
      const targets = players
        .map((p) => p.id)
        .filter((id) => (only === undefined ? waits(id) || (onScreen.includes(id) && (cards[id] ?? []).some((s) => s != null)) : id === only));
      // An approved card is left alone rather than attempted. The action
      // refuses it either way, but a group is saved in one loop — one throw
      // part-way through would drop the rounds of everyone after it in the
      // fourball, under a button that said Save.
      const locked = targets.filter((id) => isCardLocked(cardStatus[id] ?? ""));
      /**
       * ONE BAD CARD MUST NOT TAKE THE REST OF THE FOURBALL WITH IT.
       *
       * The note above guards the approved-card case and stops there, and the
       * hazard it describes was live for every OTHER throw `saveScorecard`
       * makes — a stroke the boundary refuses, a partial card, a revision
       * conflict. The loop had no catch, so the throw escaped the transition:
       * the cards before it were written, the cards after it were not, and
       * `setSaved` never ran, so the screen said NOTHING AT ALL under a button
       * that said Save. Two players' rounds silently missing is worse than the
       * refusal it came from.
       *
       * So each card is saved on its own account and its failure is reported
       * by name. `err.message` is the sentence the server wrote — `strokeFault`
       * names the hole and the number — and the fallback covers a transport
       * failure, which has no useful message of its own.
       */
      // An approved card with nothing typed on it was only passed over: the note says so, and it is no refusal.
      const failed: Array<{ id: string; why: string; certified?: boolean }> = locked.filter(waits).map((id) => ({ id, why: APPROVED_NOT_SENT }));
      const taken: string[] = [];
      // What each of them did to a knockout's draw, where one was corrected in a closed round.
      const ofTheDraw: (string | undefined)[] = [];
      // The cards as they stand once the server's answers are in: the note is true of THESE.
      const after: Record<string, KeptHole[]> = { ...cards };
      for (const id of targets.filter((id) => !locked.includes(id))) {
        // As it is when its turn comes: a score given while the card before it was on its way goes with it, and is the last press.
        const { why, after: stands, said, certified } = await saveOne(id, latestCards.current[id] ?? new Array(holes).fill(null), certificate);
        after[id] = stands;
        ofTheDraw.push(said);
        if (why === "") taken.push(id);
        else failed.push({ id, why, certified });
      }
      const draw = drawSaidInOnePress(ofTheDraw);
      const named = (id: string) => players.find((p) => p.id === id)?.name ?? "A card";
      const refusedNow = failed.map((f) => ({ ...f, stays: toSend(f.id, after[f.id] ?? []).waits.length === 0 }));
      setRefusals((said) => (only === undefined ? refusedNow : [...said.filter((r) => r.id !== only), ...refusedNow]));
      // Never a bare "Saved." while another card is not: then it says whose was.
      const othersWait =
        players.some((p) => !taken.includes(p.id) && toSend(p.id, after[p.id] ?? []).waits.length > 0) ||
        (only !== undefined && refusals.some((r) => r.id !== only));
      const note = failed.length || othersWait
        ? taken.length > 0 ? `Saved: ${taken.map(named).join(", ")}.` : ""
        : locked.length
        ? lockedSaveNote(locked.map(named), targets.length - locked.length, !!readOnlyBecause)
        : "Saved.";
      setSaved({
        // What a corrected card did to the draw is said whatever became of the others: that card is in.
        text: [note, draw].filter(Boolean).join(" "),
        // What was actually sent, and who was on screen when it was.
        cards: JSON.stringify(after),
        playerId,
      });
    });
  const save = () => saveCards(cards);

  /**
   * A CASUAL CARD SAVES ITSELF — and only the cards this phone changed.
   *
   * A Save button at the foot of a hole-by-hole card is a round lost the day
   * somebody walks off the 18th without pressing it. So a moment after the
   * last tap, every card that differs from what this phone last sent goes, and
   * every card with a hole the club may not hold (`cardToSend`).
   *
   * ONLY THOSE. The friends may be keeping their own cards on their own phones
   * by the round's code, and sending every card on the screen would write this
   * phone's stale copy of theirs over the holes they just entered. A card the
   * host never touched is never sent.
   *
   * A refusal is shown by name, as the button's save does, and is not retried
   * in a loop: the same card is not sent again until it changes or somebody
   * presses Try again.
   */
  const lastSent = useRef<Record<string, string>>(
    Object.fromEntries(players.map((p) => [p.id, JSON.stringify(cardsByPlayer[p.id] ?? new Array(holes).fill(null))])),
  );
  const refused = useRef("");
  const [retry, setRetry] = useState(0);
  /** The cards this phone differs on from what it last sent. */
  const changedIn = (snapshot: Record<string, KeptHole[]>) =>
    players
      .map((p) => p.id)
      .filter(
        (id) =>
          // A card cleared here still has its clearing to send: the club holds the scores. So has one put back after an answer was lost.
          (toSend(id, snapshot[id] ?? []).waits.length > 0 ||
            (JSON.stringify(snapshot[id] ?? []) !== lastSent.current[id] && (snapshot[id] ?? []).some((s) => s != null))) &&
          !isCardLocked(cardStatus[id] ?? ""),
      );
  /**
   * One send at a time, each behind the last, and each taking the cards and
   * what this phone has read of them only when its turn comes. So a card is
   * never sent twice, an older copy can never land after a newer one, and a
   * hole the last answer brought in is never sent back as a blank.
   */
  const inFlight = useRef<Promise<unknown>>(Promise.resolve());
  /**
   * Each card the last send carried, as the CLUB holds it now, for the note that follows it (`cardsAtTheClub`). Not the
   * card on the screen: a tap made while the save was going is on it and not sent, and "Saved." was said over it (12 Dec 2026).
   */
  const storedBy = useRef<Record<string, KeptHole[]>>({});
  /** The card as this phone holds it, kept for the round the club deleted, and the card that says so told at once. */
  const keepGone = (snapshot: Record<string, KeptHole[]>) => {
    goneRef.current = true;
    setGone(true);
    const kept: GoneRound = {
      stageId,
      players: cardPlayers.map((p) => ({ name: p.name, scores: figuresOf(snapshot[p.id] ?? []) })),
      pars: pars.slice(0, holes),
      firstHole,
    };
    try {
      window.localStorage.setItem(goneRoundKey(stageId), JSON.stringify(kept));
    } catch {
      /* the store would not take it: the words are still said where the card was */
    }
    window.dispatchEvent(new Event(ROUND_GONE_EVENT));
  };
  const sendChanged = () => {
    /** These cards, as they are now. `again`: the ones refused over nothing but this phone's own earlier score (`cardCame`). */
    const send = async (ids: string[]): Promise<{ failed: { id: string; why: string }[]; again: { id: string; why: string }[] }> => {
      const failed: { id: string; why: string }[] = [];
      const again: { id: string; why: string }[] = [];
      if (ids.length === 0) return { failed, again };
      const snapshot = latestCards.current;
      const sending = ids.map((id) => ({ id, ...going(id, snapshot[id] ?? new Array(holes).fill(null)) }));
      const saveFor = (id: string) => sending.find((c) => c.id === id)?.save;
      // ONE request for every card — see `saveScorecards`: a second request
      // sent as the scorer leaves can be aborted, and its card lost.
      try {
        const results = await saveScorecards(
          stageId,
          sending.map(({ id, save, named }) => ({
            playerId: id,
            strokes: figuresOf(save.sent),
            read: figuresOf(named),
            pickUps: marksOf(save.sent),
            readPickUps: marksOf(named),
            ...(save.from ? { from: save.from } : {}),
          })),
        );
        // The round is gone at the club: final, and said once, by the card that keeps it, never as a card that failed.
        if (results.some((r) => !r.ok && isRoundGoneAnswer(r.error))) {
          keepGone(snapshot);
          return { failed: [], again: [] };
        }
        for (const r of results) {
          const why = saidAtTheDesk(r, r.error ?? "It didn't save — try again.", isStaff);
          const save = saveFor(r.playerId);
          if (!save) {
            // "Too many cards in one save": said of no card by name.
            if (!r.ok) failed.push({ id: r.playerId, why });
            continue;
          }
          const card = r.ok ? r.stored : r.theirs;
          const stored = card ? keptCard(card, r.pickUps, holes) : null;
          const { then, disputed } = came(
            r.playerId,
            save,
            r.ok ? { is: "taken", stored: stored ?? save.sent } : { is: notOkAnswer(r).is, ...(stored ? { theirs: stored } : {}) },
            r,
          );
          if (then === "saved") {
            noQuestion(r.playerId);
            // What was sent, unless the server's card brought in holes this phone had not seen.
            lastSent.current[r.playerId] = JSON.stringify(stored ?? save.sent);
            if (stored) storedBy.current[r.playerId] = stored;
            continue;
          }
          if (then === "ask" && stored) askWhich(r.playerId, stored, disputed);
          (then === "again" ? again : failed).push({ id: r.playerId, why });
        }
      } catch (err) {
        const why = noSignal(err) ? NO_SIGNAL_WORDS : scoreRefusalWords(err) || "It didn't save — try again.";
        sending.forEach(({ id, save }) => came(id, save, thrownAnswer(err)));
        failed.push(...ids.map((id) => ({ id, why })));
      }
      return { failed, again };
    };
    const run = inFlight.current.then(async () => {
      // A send queued behind the one that was answered "deleted": nothing goes to a round that is gone.
      if (goneRef.current) return [];
      const first = await send(changedIn(latestCards.current));
      const second = await send(first.again.map((c) => c.id));
      return [...first.failed, ...second.failed, ...second.again];
    });
    inFlight.current = run.catch(() => undefined);
    return run;
  };
  // Leaving inside the 600ms — or while a save is still going — sends what
  // is left then. See `useSaveBeforeLeaving`.
  useSaveBeforeLeaving(() => {
    if (casual) void sendChanged();
  });
  useEffect(() => {
    if (!casual || pending || gone) return;
    const now = JSON.stringify(cards);
    if (refused.current === now) return;
    if (changedIn(cards).length === 0) return;
    const timer = window.setTimeout(() => {
      startTransition(async () => {
        storedBy.current = {};
        const failed = await sendChanged();
        // Answered "deleted": nothing was saved, so nothing may say Saved.
        if (goneRef.current) return;
        const after = cardsAtTheClub(cards, storedBy.current);
        refused.current = failed.length ? after : "";
        const named = (id: string) => players.find((p) => p.id === id)?.name ?? "A card";
        setSaved({
          text: failed.length ? reasonsNotSaved(failed.map((f) => ({ who: named(f.id), why: f.why }))).join(" ") : "Saved.",
          cards: after,
          playerId,
        });
      });
    }, 600);
    return () => window.clearTimeout(timer);
    // `retry` re-arms it after a refusal; the rest is what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [casual, cards, pending, retry, gone]);
  const autoFailed = casual && !pending && refused.current !== "" && refused.current === JSON.stringify(cards);

  const toggleListen = () => {
    if (listening) {
      // Stop the recogniser, not just the button — see `dictation.test.ts`.
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setListening(false);
      return;
    }
    // The hole it starts from, and what each hole held, are those of the press (`spoken-holes.ts`).
    const cardNow = () => cardsNow.current[playerId] ?? new Array<KeptHole>(holes).fill(null);
    const from = micPressed(cardNow());
    const mine = { id: playerId, already: shutAs(playerId) !== "" };
    speech.current = mine;
    const started = startDictation({
      onTranscript: (transcript) => {
        if (speech.current !== mine) return;
        speech.current = null;
        setListening(false);
        const card = pars.slice(0, holes);
        const parsed = parseStrokesTranscript(transcript, card, from.start, firstHole);
        const as = shutNow.current(playerId);
        if (as !== "") {
          setListenHint(spokenShutWords(as, { who: nameOf(playerId), figure: parsed.length === 1 ? parsed[0] : undefined, already: mine.already }));
          return;
        }
        const now = cardNow();
        const { put, left } = spokenOver(from, parsed, now);
        const stopped = cardStoppedWords(strokesStop(transcript, card, from.start, firstHole), { stopped: from.start + parsed.length, now, put, firstHole, who: nameOf(playerId) });
        for (const { hole, figure } of put) keepHole(playerId, hole, holedIn(figure), true);
        spoken.add(playerId, left);
        setListenHint(
          (put.length
            ? `Heard: “${transcript}” — filled ${put.length} hole${put.length === 1 ? "" : "s"}. Review and Save.`
            : parsed.length || stopped
              ? `Heard: “${transcript}”.`
              : `Heard: “${transcript}” — didn’t catch any scores, try again.`) + (stopped && ` ${stopped}`),
        );
      },
      onError: () => {
        if (speech.current === mine) setListenHint("Didn’t catch that — try again or type it.");
      },
      onEnd: () => {
        // A microphone pressed since is another speech, and is still listening.
        if (speech.current !== null && speech.current !== mine) return;
        speech.current = null;
        setListening(false);
      },
    });
    if (!started) {
      speech.current = null;
      setListenHint("Voice entry isn’t supported in this browser — type the scores instead.");
      return;
    }
    recognitionRef.current = started;
    setListening(true);
    setListenHint("Listening…");
  };

  // The card is the phone's now (`RoundGoneOnPhone`, above every screen): the pad would offer scoring a round that is gone.
  if (gone) return null;

  if (players.length === 0) {
    return (
      <div className="card elev-sm">
        <span className="text-muted" style={{ fontSize: 13 }}>
          No confirmed players yet — add them on the <Link href="/registration">Entries</Link> screen.
        </span>
      </div>
    );
  }

  /** The first card still to be asked about. One whose scores have come to agree meanwhile is passed over, never in the way of the next. */
  const asking = conflicts
    .map(({ id, theirs, disputed, certified }) => {
      const { read, waits } = toSend(id, cards[id] ?? []);
      // Over a certified card every score waiting here is asked about: none of them goes without the answer.
      return { id, theirs, certified, both: twoAnswers({ shown: cards[id] ?? [], base: read, stored: theirs, disputed: certified ? waits : disputed }) };
    })
    .find((c) => c.both !== null);
  // Said by the question itself while it is open.
  const refusalsSaid = refusalsNow.filter((r) => !conflicts.some((c) => c.id === r.id && c.certified));
  /** Keep mine, or Change it. */
  const keepMine = () => {
    if (!asking?.both) return;
    // Adopt their card as what was read, so the next write is no longer
    // stale, then send ours over it. The destructive choice, only ever
    // reached by somebody pressing it.
    const { id, theirs, both, certified } = asking;
    const { mine } = both;
    readAndShow(id, cardChosen<KeptHole>(savesOf(id), theirs), () => mine, askedAbout(both));
    // Said again, by somebody who has now seen the club's.
    pressesOf(id).again(mine, askedAbout(both));
    noQuestion(id);
    // Answered: its words go with the question, before the save that says it is on its way.
    if (certified) setRefusals((said) => said.filter((r) => r.id !== id));
    if (casual) {
      refused.current = "";
      setRetry((n) => n + 1);
    } else saveCards({ ...cards, [id]: mine }, id, certified ? "change" : undefined);
  };
  const takeTheirs = () => {
    if (!asking?.both) return;
    // Theirs on the holes both changed; a hole only typed here stays typed, and goes now. So does theirs, said by somebody
    // who has seen both, where this screen's own save may still land (a casual round sends by itself: the card has changed).
    const { id, theirs, both } = asking;
    const { mine, theirs: answer } = both;
    const picked = theirsChosen<KeptHole>(savesOf(id), { holes: askedAbout(both), mine, theirs: answer });
    const numbered = picked.goes.length > 0 && pressesOf(id).again(answer, picked.goes);
    lastSent.current[id] = JSON.stringify(theirs);
    readAndShow(id, cardChosen<KeptHole>(numbered ? picked.card : savesOf(id), theirs), () => answer, askedAbout(both));
    noQuestion(id);
    refused.current = "";
    if (!casual && toSend(id, answer).waits.length > 0) saveCards({ ...cards, [id]: answer }, id);
  };
  // Save is named only while it can send one of the cards. An approved one says what has to happen first, once: not again where its refusal does.
  const saveHelps = !casual && !readOnlyBecause && !!player && notSaved.some((c) => !approved(c.id));
  const approvedWaiting = readOnlyBecause ? [] : notSaved.filter((c) => isCardLocked(cardStatus[c.id] ?? "") && !refusalsNow.some((r) => r.id === c.id));
  const notSavedLine = [
    notSavedWords(notSaved.map((c) => ({ name: nameOf(c.id), holes: c.holes })), keptHere, saveHelps ? "Press Save scorecard." : "").trim(),
    ...approvedWaiting.map((c) => `${nameOf(c.id)}: the card is already approved. An organizer has to reopen it below before it can be changed.`),
  ].filter(Boolean).join(" ");

  // The grid, the hole columns and the par-marked score box all moved to
  // ScorecardTable when the two scorecards in this app became one. The marks
  // went with them — a birdie ring on a hole you know you bogeyed is still
  // caught the moment it appears, now on both screens instead of one.

  /** Reading a card from a photo — open for staff, behind More for a player. */
  const photoReader = (
    <CardPhotoReader
      available={cardScanAvailable}
      stageId={stageId}
      players={cardPlayers}
      holeCount={holes}
      onReading={(rows) => {
        // Merge rather than replace: a hole the reader could not
        // make out must not wipe a score already typed in by hand.
        // A figure read off the card was holed out in it; the same figure again changes nothing said of the hole.
        const readOnto = (current: KeptHole[], strokes: (number | null)[]) =>
          current.map((existing, i) => (strokes[i] == null || strokes[i] === figureOf(existing) ? existing : holedIn(strokes[i])));
        for (const { playerId: id, strokes } of rows) {
          const now: KeptHole[] = cardsNow.current[id] ?? new Array(holes).fill(null);
          readOnto(now, strokes).forEach((v, i) => {
            if (!sameHole(v, now[i])) pressed(id, i, v);
          });
        }
        setCards((prev) => {
          const next = { ...prev };
          for (const { playerId: id, strokes } of rows) next[id] = readOnto(next[id] ?? new Array(holes).fill(null), strokes);
          return next;
        });
      }}
    />
  );

  // On a casual round's hole view the card IS the group: whose card the picker
  // chooses, and that one player's totals, describe nobody in particular —
  // each row carries its own "+1 thru 7".
  const onePlayerHead = !casual || view === "card";
  // The player chosen is not in this round any more, or nobody is: no card is drawn, so nothing typed can land on another's.
  const nobody = !player && (onePlayerHead || cardPlayers.length === 0);

  // A casual card saves itself, so it says this only when that has failed. Said with no card open too: what waits is another player's.
  const notSavedYet = <NotSavedYet words={!pending && (!casual || autoFailed) ? notSavedLine : ""} notes={[notPutBack, ...(casual ? [] : Object.values(clubSince))].filter(Boolean).join(" ")} />;

  /* THE VOICE ROW (S5b, E4). In the hole view, which is a phone's, it follows hole 1's pad so the pad is on the
     first screen; beside the full card it stays above the grid. One element, in one place at a time, in screen
     order and DOM order alike. Nothing is hidden. */
  const voiceRow = (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: view === "hole" ? 14 : 10 }}>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={toggleListen}
          style={listening ? { color: "var(--color-accent-200)", borderColor: "var(--color-accent)" } : undefined}
        >
          <Icon name={listening ? "ph-fill ph-microphone" : "ph ph-microphone"} />{" "}
          {listening ? "Listening…" : "Voice entry"}
        </button>
        <span className="text-muted" style={{ fontSize: 13 }}>{listenHint}</span>
      </div>
      {/* What the mic does, beside the mic. One component for all four so they
          cannot drift into four different promises — see `MicNote`. */}
      <MicNote style={{ marginTop: 6 }} />
    </>
  );

  /** Whose card. In the new look it is the card's title, and a name alone: the figure he plays off stands with the round's own. */
  const named = (p: StrokePlayer) => (room && !players.some((o) => o.id !== p.id && o.name === p.name) ? p.name : `${p.name} (${roundFigureLabel(p, playsOff[p.id])})`);
  const choice = (
    <select ref={picker} id={`${stageId}-entry-player`} className={room ? "er-player" : "input"} value={player ? playerId : ""} onChange={(e) => choose(e.target.value)}>
      {!player && <option value="">Choose a player</option>}
      {absentPlayers.length === 0 ? (
        players.map((p) => (
          <option key={p.id} value={p.id}>{named(p)}</option>
        ))
      ) : (
        <>
          <optgroup label="Playing this round">
            {presentPlayers.map((p) => (
              <option key={p.id} value={p.id}>{named(p)}</option>
            ))}
          </optgroup>
          <optgroup label="Marked out this week">
            {absentPlayers.map((p) => (
              <option key={p.id} value={p.id}>{named(p)}</option>
            ))}
          </optgroup>
        </>
      )}
    </select>
  );
  const markedOut = player?.absent && (
    <p className="text-muted" style={{ fontSize: 13, margin: room ? "0 0 10px" : "4px 0 0", lineHeight: 1.45 }}>
      <Icon name="warning-circle" /> {player.name} is marked out for this round. Entering a card
      here still counts it — change who is playing on the{" "}
      <Link href="/foursomes">Tee times &amp; draw</Link> if they did play.
    </p>
  );
  const figureOfRound = (t: CardTotal) =>
    t === "gross"
        ? (cardGrossTotal({ strokes, pickedUp: pickedUpOn(playerId), holes })?.total ?? "—")
        : !card.played
          ? "—"
          : t === "net"
            ? card.net
            : t === "toPar"
              ? toParText(card.toPar)
              : card.points;

  const inside = (
    <>
      {/* The whole-card dictation is not on a casual round: its card is kept a
          hole at a time, and the mic beside the hole ("Bea five, me four") is
          the one that fits that. */}
      {room && markedOut}
      {readOnlyBecause && !room && (
        <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.45 }}>
          <Icon name="lock-simple" /> {readOnlyBecause}
        </p>
      )}
      {nobody ? (
        <>
          {playerId && <p role="status" style={{ margin: "12px 0 0", fontSize: 15, lineHeight: 1.45 }}>{nameOf(playerId)} is no longer in this round.</p>}
          {!room && notSavedYet}
        </>
      ) : (
      // Shut until the page's script is running: a score typed before it would be typed for the player the server chose.
      <fieldset disabled={!!readOnlyBecause || !live} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      {/* The voice row is ONE element drawn in one of two places (`voiceRow`): above the grid, or after hole 1's pad. */}
      {!casual && !readsOnly && view !== "hole" && voiceRow}

      {/* Two windows onto one card. The grid is for a desk and a stack of
          returned cards; the hole view is for a phone on the course. Both write
          to the same state, so switching never loses a score.

          A casual round offers the other window from the foot of the card
          instead — it opens on the hole and nearly always stays there. */}
      {!casual && !readsOnly && (
      <div style={{ display: "flex", gap: 6, marginTop: room ? 0 : 14 }}>
        {(["hole", "card"] as const).map((v) => (
          <button
            key={v}
            type="button"
            className="btn btn-secondary"
            onClick={() => setView(v)}
            aria-pressed={view === v}
            style={
              view === v
                ? { color: "var(--color-accent-200)", borderColor: "var(--color-accent)", fontSize: 13 }
                : { fontSize: 13 }
            }
          >
            <Icon name={v === "hole" ? "ph ph-flag" : "ph ph-table"} />{" "}
            {v === "hole" ? "Hole by hole" : "Full card"}
          </button>
        ))}
      </div>
      )}

      {view === "hole" && !readsOnly ? (
        <div style={{ marginTop: casual ? 0 : 14 }}>
          {teeGroups.length > 0 && !casual && (
            <div className="field" style={{ marginBottom: 14 }}>
              <label htmlFor={`${stageId}-entry-scoring`}>Scoring</label>
              <select
                id={`${stageId}-entry-scoring`}
                className="input"
                value={groupIdx}
                onChange={(e) => setGroupIdx(Number(e.target.value))}
              >
                <option value={-1}>{player ? `${player.name} only` : "One player"}</option>
                {teeGroups.map((g, i) => (
                  <option key={i} value={i}>
                    {[g.name || `Group ${i + 1}`, g.time].filter(Boolean).join(" · ")} —{" "}
                    {g.playerIds.length} players
                  </option>
                ))}
              </select>
            </div>
          )}
          <HoleByHoleCard
            players={cardPlayers}
            cards={Object.fromEntries(cardPlayers.map((p) => [p.id, figuresOf(cards[p.id] ?? [])]))}
            pars={pars}
            yards={yards}
            strokeIndex={strokeIndex}
            holes={holes}
            firstHole={firstHole}
            meId={meId && cardPlayers.some((p) => p.id === meId) ? meId : undefined}
            voice={casual}
            // A score put in here was holed out in it, whatever the figure (A063).
            onSet={(pid, i, v, bySpeech) => {
              // That nothing went in is read by the next score.
              if (speech.current === null && listenHint.includes(NOTHING_PUT_IN)) setListenHint(TAP_THE_MIC);
              keepHole(pid, i, holedIn(v), bySpeech);
            }}
            shutAs={shutAs}
            spoken={spoken}
            // Said beside the desk's own microphone, which a casual round has not.
            onMicLost={casual ? undefined : () => setListenHint(micStoppedWords("card"))}
            // The phones' own button: the committee sees which holes were picked up, and puts one right.
            {...(table
              ? {
                  pickedUp: Object.fromEntries(cardPlayers.map((p) => [p.id, pickedUpOn(p.id)])),
                  onPickUp: pickUp,
                  seenPickedUp: (id: string, hole: number) => {
                    const seen = pressesOf(id).seenOn(hole);
                    return seen && cardPickUps([seen.value], table)[0];
                  },
                }
              : {})}
          />
        </div>
      ) : (
      <div style={{ marginTop: 12 }}>
        {/* The one scorecard in this app. The player's card renders the same
            component, so a card checked on a phone and the same card on the
            console cannot show different totals. */}
        <ScorecardTable
          holes={holes}
          pars={pars}
          yards={yards}
          strokeIndex={strokeIndex}
          strokes={strokes}
          brand={brand}
          courseName={courseName}
          venueIsHome={venueIsHome}
          firstHole={firstHole}
          /* Which set THIS player is on. Resolved on the server through the
             tee policy and the flight, so a mixed field — championship,
             seniors, ladies off three sets — names the right one per card. */
          tee={player?.tee ?? null}
          shotsPerHole={shotsOf(playerId)}
          onSet={readsOnly ? undefined : (i: number, v: number | null) => keepHole(playerId, i, holedIn(v))}
          pickedUp={pickedUpOn(playerId)}
          onPickUp={table && !readsOnly ? (i: number, on: boolean) => pickUp(playerId, i, on) : undefined}
          roundOver={roundOver}
        />
        {/* How a pick-up is put in and taken out of the grid: typing a score over the X says the hole was holed out. */}
        {table && !readOnlyBecause && !readsOnly && (
          <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.45 }}>
            X is a hole picked up. Type X to mark one, or type the score over it.
          </p>
        )}
      </div>
      )}

      {!casual && !readsOnly && view === "hole" && voiceRow}

      {/* TWO SCORES FOR ONE HOLE: only the holes both changed are asked about; every other hole keeps its score either way. */}
      {asking?.both && (
        <div style={{ margin: "12px 0" }}>
          {asking.certified ? (
          <DeskCertifiedCard
            key={asking.id}
            whose={nameOf(asking.id)}
            since={asking.certified === "since"}
            mine={asking.both.mine}
            theirs={asking.both.theirs}
            firstHole={firstHole}
            busy={pending}
            onKeep={takeTheirs}
            onChange={keepMine}
          />
          ) : (
          <div key={asking.id} ref={bringIntoView}>
            <CardConflict
              kind="opened"
              whose={nameOf(asking.id)}
              mine={asking.both.mine}
              theirs={asking.both.theirs}
              pars={pars}
              firstHole={firstHole}
              busy={pending}
              onKeepMine={keepMine}
              onTakeTheirs={takeTheirs}
            />
          </div>
          )}
        </div>
      )}

      <SpokenLeft cards={players.map((p) => ({ who: p.name, left: spoken.of(p.id) }))} firstHole={firstHole} />
      <ChangedOnCards cards={players.map((p) => ({ id: p.id, who: p.name, over: changedSince.of(p.id), firstHole }))} />

      {/* Who was not saved and why, directly over the button that was pressed. */}
      {!room && refusalsSaid.length > 0 && (
        <p role="alert" data-not-taken style={{ margin: "12px 0 0", fontSize: 14, lineHeight: 1.45, fontWeight: 600, color: "var(--color-danger)" }}>
          {reasonsNotSaved(refusalsSaid.map((r) => ({ who: nameOf(r.id), why: r.why }))).join(" ")}
        </p>
      )}
      {/* Where the button those words name is. */}
      {!room && refusalsSaid.some((r) => r.certified) && (
        <Link href={`/me/card?round=${encodeURIComponent(stageId)}`} className="btn btn-secondary" style={{ minHeight: 48, marginTop: 10 }}>
          Open My card
        </Link>
      )}

      {casual ? (
        /* No Save button: the card saves itself (see `lastSent`). What is left
           is whether it has, and the other window onto the card. */
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--color-divider)", flexWrap: "wrap", gap: 8 }}>
          <span style={{ fontSize: 14, color: autoFailed ? "var(--color-danger)" : "var(--color-neutral-400)", minWidth: 0 }} role="status" aria-live="polite">
            {pending ? "Saving…" : saveNote ?? ""}
          </span>
          <span style={{ display: "flex", gap: 8 }}>
            {autoFailed && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 44 }}
                onClick={() => {
                  refused.current = "";
                  setRetry((n) => n + 1);
                }}
              >
                Try again
              </button>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: 44 }}
              onClick={() => setView(view === "hole" ? "card" : "hole")}
            >
              <Icon name={view === "hole" ? "ph ph-table" : "ph ph-flag"} />{" "}
              {view === "hole" ? "See the full card" : "Back to the hole"}
            </button>
          </span>
        </div>
      ) : !room && (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--color-divider)", flexWrap: "wrap", gap: 8 }}>
        <span className="text-muted" style={{ fontSize: 13 }}>
          {progressLine(card, holes)}
          {saidNote && (
            <>
              {" · "}
              <span role="status" aria-live="polite">{saidNote}</span>
            </>
          )}
        </span>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
          <Icon name="check" /> Save scorecard
        </button>
      </div>
      )}
      {!room && notSavedYet}

      {/* Another way to get a card in without typing it. It fills the grid
          above and does not save; the submit is still what writes anything.

          BELOW the card, not above it (2026-10-04). Walked at 393px it sat
          between a player on the first tee and hole 1's buttons — a locked
          "coming soon" panel taking most of a screen of scrolling on every
          visit. A returned card photographed at the desk is read after the
          round, so here is where it is reached for anyway. */}
      {/* Not on a casual round: it is scored on the phone, and reading a
          returned paper card is a desk's job a friendly does not have. */}
      {cardPlayers.length > 0 && (photoFolded || room) && !casual && !readsOnly && (
        <details style={{ marginTop: 14 }}>
          <summary
            className="touch-target"
            style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 15, fontWeight: 600, color: "var(--color-accent-200)", listStyle: "none" }}
          >
            <Icon name="caret-down" aria-hidden />
            More: Read a paper card from a photo
          </summary>
          <div style={{ marginTop: 10 }}>{photoReader}</div>
        </details>
      )}
      {cardPlayers.length > 0 && !photoFolded && !room && !casual && <div style={{ marginTop: 14 }}>{photoReader}</div>}
      </fieldset>
      )}
    </>
  );

  if (room) {
    /** The cards the pad is scoring: a tee group by its name, or the one player. */
    const group = !readsOnly && view === "hole" && cardPlayers.length > 1 ? teeGroups[groupIdx] : undefined;
    const whose = group ? [group.name || `Group ${groupIdx + 1}`, group.time].filter(Boolean).join(", ") : nameOf(playerId);
    const far = `${card.played} of ${holes}`;
    const waiting = notSaved.length > 0 && `Not saved yet${notSaved.length > 1 || notSaved[0].id !== playerId ? `: ${notSaved.map((c) => nameOf(c.id)).join(", ")}` : ""}`;
    const isApproved = isCardLocked(cardStatus[playerId] ?? "");
    const refusal = readsOnly && notReopened?.id === playerId ? notReopened.why : refusalsSaid.length > 0 ? reasonsNotSaved(refusalsSaid.map((r) => ({ who: nameOf(r.id), why: r.why }))).join(" ") : null;
    const yes = () => {
      setNotReopened(null);
      startTransition(async () => {
        const res = await inWords(() => reopenScorecard(stageId, playerId), { not: "Not reopened", nothingTyped: true });
        setReopening("");
        if (!res.ok) setNotReopened({ id: playerId, why: res.error ?? "Not reopened." });
      });
    };
    return (
      <>
        <EntryRoom
          kicker={room.kicker}
          title={<><label className="sr-only" htmlFor={`${stageId}-entry-player`}>Player</label>{choice}</>}
          state={nobody ? null : isApproved ? "Approved" : far}
          approved={isApproved}
          figures={nobody ? [] : [
            ...cardTotals(scoringBasis, format).map((t) => ({ label: TOTAL_LABEL[t], value: figureOfRound(t) })),
            ...(playsOff[playerId] === undefined ? [] : [{ label: "Plays off", value: playsOff[playerId] }]),
          ]}
          line={nobody ? null : asksReopen ? { says: reopenCardQuestion(nameOf(playerId)) } : { lead: whose, says: ["", !group && far, readOnlyBecause || waiting || (readsOnly && "Approved")].filter((w, i) => i === 0 || w).join(" · ").trim(), told: readOnlyBecause || waiting || readsOnly ? "" : saidNote }}
          press={nobody || readOnlyBecause ? null : asksReopen ? { label: "Reopen the card", busy: pending ? "Reopening…" : null, onPress: yes } : readsOnly ? null : { label: "Save scorecard", busy: pending ? "Saving…" : null, onPress: save }}
          second={readsOnly && room.isAdmin && !readOnlyBecause && (
            <button type="button" className="r-second" aria-disabled={footWaits || pending || undefined} onClick={() => !footWaits && !pending && setReopening(asksReopen ? "" : playerId)}>
              {asksReopen ? "Keep" : "Reopen this card"}
            </button>
          )}
          refused={refusal}
          refusedWayOut={refusalsSaid.some((r) => r.certified) ? { says: "Open My card", href: `/me/card?round=${encodeURIComponent(stageId)}` } : null}
        >
          {inside}
        </EntryRoom>
        {notSavedYet}
      </>
    );
  }

  return (
    // A casual round's hole view is not framed twice: the hole card is the card.
    <div className={casual && view === "hole" ? undefined : "card elev-sm"}>
      {onePlayerHead && (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div className="field" style={{ minWidth: 220 }}>
          <label htmlFor={`${stageId}-entry-player`}>Player</label>
          {/* Split into two groups when a league has marked anybody out, and
              left as one flat list when it has not — a tournament has no
              "this week" and a lone optgroup labelled "Playing this round"
              would be a heading over the whole field.

              The absent are kept, and kept SECOND. A player who turned up
              unannounced still played, and a card is the proof; what this
              stops is the misclick, not the entry. */}
          {choice}
          {markedOut}
        </div>
        {/* The figures this round is actually scored on, in reading order.
            All four used to show on every card, so a gross medal reported a
            Net and a Stableford total the tournament never reads, and a
            Stableford round gave "to par" equal billing with the points it is
            won on. Two of four numbers being noise is worse than two numbers:
            on a phone in the sun the reader has to work out which is theirs.
            `cardTotals` is derived from the round, so this cannot drift from
            how the round is scored. */}
        <div style={{ display: "flex", gap: 18, textAlign: "center" }}>
          {cardTotals(scoringBasis, format).map((t) => (
            <div key={t}>
              <div className="card-kicker">{TOTAL_LABEL[t]}</div>
              <div
                style={{
                  fontFamily: "var(--font-heading)",
                  fontSize: 22,
                  color:
                    t === "toPar"
                      ? "var(--color-accent-200)"
                      : t === "points"
                        ? "var(--color-accent-2-200)"
                        : undefined,
                }}
              >
                {figureOfRound(t)}
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {inside}
    </div>
  );
}
