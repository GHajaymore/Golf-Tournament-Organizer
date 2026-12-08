"use client";
import { roundFigureLabel } from "@/lib/domain/handicap-label";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "@/components/RoomLink";
import { CardPhotoReader } from "@/components/CardPhotoReader";
import { HoleByHoleCard } from "@/components/HoleByHoleCard";
import { ScorecardTable, type CardBrand } from "@/components/ScorecardTable";
import {
  computeStrokeCard,
  toParText,
  parseStrokesTranscript,
  stablefordPointsForHole,
  modifiedStablefordForHole,
} from "@/lib/domain";
import { boardKind } from "@/lib/formats";
import { cardTotals, TOTAL_LABEL } from "@/lib/domain/card-totals";
import { isCardLocked } from "@/lib/domain/card-approval";
import { visibleSaveNote, lockedSaveNote, type SavedNote } from "@/lib/domain/save-note";
import { saveScorecard, saveScorecards } from "@/app/actions/tournament";
import { CardConflict } from "@/components/CardConflict";
import { adoptStored } from "@/lib/domain/card-write";
import { Icon } from "./Icon";
import { MicNote } from "./MicNote";
import { useSaveBeforeLeaving } from "./useSaveBeforeLeaving";
import { useWarnBeforeLeaving } from "./useWarnBeforeLeaving";
import { usePendingCard, type PendingCard } from "./usePendingCard";
import { cardRevision, playersKeptOn, type SendOutcome, type SyncStatus } from "@/lib/domain/pending-card";
import { startDictation, type Dictation } from "@/lib/dictation";

type Strokes = (number | null)[];
type SaveAnswer = Awaited<ReturnType<typeof saveScorecard>>;

/**
 * ONE PLAYER'S CARD ON ITS WAY TO THE CLUB, kept on this phone first — the staff card's use of
 * `usePendingCard`, the same queue the player's own card and a marker's partners use
 * (`PartnerQueue` in GroupScoring), so "kept on the phone until the server has it" is one rule.
 *
 * Renders nothing. A hook cannot run in a loop, so each player the phone holds a card for gets
 * one of these, and ONLY those: a field of 144 mounts none until somebody presses Save or the
 * phone is found holding a copy from before.
 *
 * `outgoing` is the card to send; a new `seq` is a new press of Save. The queue is written to
 * the device in the same step it is handed the card (`push`), and `reached` tells the screen
 * when that has happened, so the line under the card is never "Saved." for a card the queue has
 * not yet been given.
 */
function StaffCardQueue({
  stageId,
  playerId,
  drawnFrom,
  outgoing,
  readOf,
  answer,
  refusedBy,
  report,
  registry,
}: {
  stageId: string;
  playerId: string;
  /** The card as the server held it when this screen was drawn. */
  drawnFrom: Strokes | null;
  outgoing: { seq: number; value: Strokes } | undefined;
  /** The card this screen read from the server, which the save names so only what changed is written. */
  readOf: (id: string) => Strokes;
  /** What the screen does with the server's answer (its chooser, its card, what the record holds). */
  answer: (id: string, sent: Strokes, res: SaveAnswer, queue: PendingCard<Strokes>) => SendOutcome<Strokes>;
  /** A refusal by the server that is not an outage (the card is locked): the screen says so and settles the queue. */
  refusedBy: (id: string, err: unknown, queue: PendingCard<Strokes>) => SendOutcome<Strokes> | null;
  report: (id: string, status: SyncStatus, recovered: Strokes | null, seq: number) => void;
  registry: { current: Record<string, PendingCard<Strokes>> };
}) {
  const me = useRef<PendingCard<Strokes> | null>(null);
  const queue = usePendingCard<Strokes>({
    stageId,
    playerId,
    voice: "staff",
    drawnFrom,
    cells: (v) => v,
    // A save is a deliberate press: nothing waits to be gathered, so it goes at once.
    debounceMs: 0,
    send: async (value) => {
      try {
        const res = await saveScorecard(stageId, playerId, value, undefined, readOf(playerId));
        return answer(playerId, value, res, me.current as PendingCard<Strokes>);
      } catch (err) {
        const outcome = me.current ? refusedBy(playerId, err, me.current) : null;
        if (outcome) return outcome;
        throw err;
      }
    },
  });
  me.current = queue;

  const [reached, setReached] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    registry.current[playerId] = queue;
  });
  useEffect(() => {
    if (!outgoing || outgoing.seq === last.current) return;
    last.current = outgoing.seq;
    queue.push(outgoing.value);
    setReached(outgoing.seq);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outgoing]);
  useEffect(() => {
    report(playerId, queue.status, queue.recovered, reached);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue.status.label, queue.status.tone, queue.recovered, reached, playerId]);
  return null;
}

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

export function StrokePlayEntry({
  players,
  pars,
  yards,
  strokeIndex,
  holes,
  stageId,
  cardsByPlayer,
  cardStatus = {},
  teeGroups = [],
  shotsByPlayer = {},
  playsOff = {},
  cardScanAvailable = true,
  photoFolded = false,
  brand,
  scoringBasis = "both",
  format = "",
  courseName = "",
  venueIsHome = false,
  firstHole = 1,
  casual = false,
  meId,
  readOnlyBecause = "",
}: {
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
  cardsByPlayer: Record<string, (number | null)[]>;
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
   */
  const presentPlayers = players.filter((p) => !p.absent);
  const absentPlayers = players.filter((p) => p.absent);
  const [playerId, setPlayerId] = useState(presentPlayers[0]?.id ?? players[0]?.id ?? "");
  const [cards, setCards] = useState<Record<string, (number | null)[]>>(() => {
    const init: Record<string, (number | null)[]> = {};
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
  useEffect(() => {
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
    if (i !== -1) setGroupIdx(i);
    // Only when the player changes: re-running on teeGroups identity would
    // fight an organizer who has deliberately switched to another group.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerId]);

  /**
   * THE CARD AS THE SERVER LAST HELD IT, per player (6 Dec 2026).
   *
   * Every save names it, so the server writes only what this screen changed and
   * only where the stored hole is still the one read here — a hole a phone saved
   * in between survives (`writeWhatChanged`). Moves on with each answer: after a
   * save to what the server now holds, after a choice to the card chosen.
   */
  const readRef = useRef<Record<string, (number | null)[]>>(
    Object.fromEntries(players.map((p) => [p.id, Array.from({ length: holes }, (_, i) => cardsByPlayer[p.id]?.[i] ?? null)])),
  );
  /** A refused save: whose card, and what the server holds now. Nothing was written. */
  const [conflict, setConflict] = useState<{ id: string; theirs: (number | null)[] } | null>(null);
  /** The server answered a save: the card it holds is what this screen read, and holes not touched since appear. */
  const heardStored = (id: string, sent: (number | null)[], stored: (number | null)[] | undefined) => {
    if (!stored) return sent;
    readRef.current[id] = stored;
    setCards((prev) => {
      const next = adoptStored(prev[id] ?? [], sent, stored);
      // Nothing new to show: the same state, so nothing redraws and "Saved." stays true.
      return JSON.stringify(next) === JSON.stringify(prev[id] ?? []) ? prev : { ...prev, [id]: next };
    });
    return adoptStored(sent, sent, stored);
  };

  const [listening, setListening] = useState(false);
  const [listenHint, setListenHint] = useState("Tap the mic and read scores in order, e.g. “four, par, birdie, six”.");
  const recognitionRef = useRef<Dictation | null>(null);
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

  // Still true? `visibleSaveNote` carries the whole reason.
  const saveNote = visibleSaveNote(saved, JSON.stringify(cards), playerId);

  const player = players.find((p) => p.id === playerId);
  const strokes = cards[playerId] ?? new Array(holes).fill(null);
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
        pointsForHole:
          boardKind(format) === "modified-stableford"
            ? modifiedStablefordForHole
            : stablefordPointsForHole,
      }),
    [strokes, pars, strokeIndex, player, shotsByPlayer, playerId, format],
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
    }));
  }, [groupIdx, teeGroups, players, playerId, shotsByPlayer]);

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
   */
  const storedCards = useRef<Record<string, (number | null)[]>>({ ...cardsByPlayer });
  const blank = () => new Array(holes).fill(null) as Strokes;

  /**
   * EVERY CARD SAVE GOES THROUGH A QUEUE THAT KEEPS IT ON THIS PHONE FIRST (`StaffCardQueue`).
   *
   * Save used to await `saveScorecard` in a loop and keep the typed scores in React state alone. With no
   * signal the request failed, nothing retried, and a reload lost them — the failure line was small grey
   * type that the next keystroke wiped. Now Save only hands each card to its queue: the device copy is
   * written, then the request is tried, retried when the signal returns, and offered back after a reload
   * (the recovered chooser, the same one the player's card shows). What the screen says comes from the
   * queues' own status, so it can never read "Saved." for a card the server does not have.
   */
  /** Whose cards have a queue: only players the phone is holding a copy for, or that were pressed Save on. */
  const [queueIds, setQueueIds] = useState<string[]>([]);
  /** The cards handed to a queue by a press of Save on this screen, in order of first press. */
  const [pushed, setPushed] = useState<string[]>([]);
  const [outbox, setOutbox] = useState<Record<string, { seq: number; value: Strokes }>>({});
  const [queueState, setQueueState] = useState<Record<string, { status: SyncStatus; recovered: Strokes | null; seq: number }>>({});
  /** What each pushed card said when it was handed over, so "Saved." is shown only over those same scores. */
  const pushedAs = useRef<Record<string, string>>({});
  /** A save the server refused for a lock: the sentence, kept until that card is pressed Save on again. */
  const [lockNotes, setLockNotes] = useState<Record<string, string>>({});
  const queues = useRef<Record<string, PendingCard<Strokes>>>({});
  const nameOf = (id: string) => players.find((p) => p.id === id)?.name ?? "A card";

  // A phone that was closed with scores unsent still holds them: give those players a queue, so the chooser can offer them back.
  useEffect(() => {
    if (casual) return;
    try {
      const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i) ?? "");
      const kept = playersKeptOn(stageId, keys).filter(
        (id) => players.some((p) => p.id === id) && !isCardLocked(cardStatus[id] ?? ""),
      );
      if (kept.length > 0) setQueueIds((prev) => Array.from(new Set([...prev, ...kept])));
    } catch {
      /* an unreadable store is not a reason to fail the screen */
    }
    // Once, for the round this screen was drawn for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageId]);

  const reportQueue = useCallback((id: string, status: SyncStatus, recovered: Strokes | null, seq: number) => {
    setQueueState((prev) => {
      const was = prev[id];
      if (was && was.status.label === status.label && was.status.tone === status.tone && was.recovered === recovered && was.seq === seq) return prev;
      return { ...prev, [id]: { status, recovered, seq } };
    });
  }, []);

  /** Hand a card to its queue: the device copy is written before anything is sent. */
  const sendCard = (id: string, value: Strokes) => {
    pushedAs.current[id] = JSON.stringify(value);
    setQueueIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setPushed((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setOutbox((prev) => ({ ...prev, [id]: { seq: (prev[id]?.seq ?? 0) + 1, value } }));
    setLockNotes((prev) => (prev[id] ? { ...prev, [id]: "" } : prev));
  };

  /** The server answered a queued card: its chooser if the card moved on, otherwise what the record holds now. */
  const answerQueued = (id: string, sent: Strokes, res: SaveAnswer, queue: PendingCard<Strokes>): SendOutcome<Strokes> => {
    if (!res.ok) {
      // Said where the press was: both cards go in front of the person. Nothing was written, and the queue keeps the card.
      setConflict({ id, theirs: res.conflict.strokes });
      queue.heard(Array.from({ length: holes }, (_, i) => res.conflict.strokes[i] ?? null));
      return "held";
    }
    const read = readRef.current[id] ?? blank();
    const stored = Array.from({ length: holes }, (_, i) => res.stored[i] ?? null);
    pushedAs.current[id] = JSON.stringify(heardStored(id, sent, stored));
    // What the record holds now: where a later Locked refusal puts this card back to.
    storedCards.current[id] = stored;
    // Holes this phone did not change, that the record holds differently, are another phone's: merged in, not a refusal.
    const merged = sent.every((v, i) => (stored[i] ?? null) === (v ?? null) || (v ?? null) === (read[i] ?? null));
    const same = sent.every((v, i) => (stored[i] ?? null) === (v ?? null));
    return { serverHolds: stored, ...(merged && !same ? { theirsWins: true } : {}) };
  };

  /** A LOCK REFUSAL puts the card back to what the record holds (WA-7); any other refusal keeps what was typed, so it can be fixed. */
  const refusedForLock = (id: string, err: unknown, queue: PendingCard<Strokes>): SendOutcome<Strokes> | null => {
    if (!(err instanceof Error) || !err.message.startsWith("Locked because")) return null;
    const back = storedCards.current[id] ?? blank();
    setCards((prev) => ({ ...prev, [id]: back }));
    setLockNotes((prev) => ({ ...prev, [id]: err.message }));
    queue.settle(back);
    return { serverHolds: back, theirsWins: true };
  };

  const save = () => {
    const targets = (view === "hole" ? cardPlayers.map((p) => p.id) : [playerId]).filter((id) =>
      (cards[id] ?? []).some((s) => s != null),
    );
    // An approved card is left alone rather than attempted. The action
    // refuses it either way, but a group is saved in one go — one refusal
    // part-way through must not drop the rounds of everyone after it in the
    // fourball, under a button that said Save.
    const locked = targets.filter((id) => isCardLocked(cardStatus[id] ?? ""));
    for (const id of targets.filter((id) => !locked.includes(id))) sendCard(id, cards[id] ?? blank());
    // Said at the press, and true whatever the signal: the locked ones were not sent. The others' words come from their queues.
    setSaved(
      locked.length
        ? { text: lockedSaveNote(locked.map(nameOf), 0, !!readOnlyBecause), cards: JSON.stringify(cards), playerId }
        : null,
    );
  };

  /** Where each card handed over on this screen has got to, by name — never "Saved." for one the queue still holds. */
  const keptLines = pushed
    .filter((id) => queueIds.includes(id))
    .map((id) => {
      const q = queueState[id];
      // Until the queue says it has been given THIS press, it has not: the line is "Saving…", never the idle "Saved.".
      const status: SyncStatus =
        q && q.seq === (outbox[id]?.seq ?? 0) ? q.status : { tone: "working", label: "Saving…", safeToLeave: false };
      return { id, status };
    });
  const stillOpen = keptLines.filter((l) => l.status.tone !== "idle");
  const keptNote =
    stillOpen.length > 0
      ? keptLines.map((l) => `${nameOf(l.id)}: ${l.status.label}`).join(" ")
      : keptLines.length > 0 && keptLines.every((l) => JSON.stringify(cards[l.id]) === pushedAs.current[l.id])
        ? "Saved."
        : "";
  const lockNote = Object.entries(lockNotes)
    .filter(([, why]) => why)
    .map(([id, why]) => `${nameOf(id)}: ${why}`)
    .join(" ");
  // Anything not yet at the club asks before the page is left, and says so in a colour that is read outdoors.
  const unsent = stillOpen.length > 0;
  // "Saving…" is a moment; waiting for signal, a refusal and a held card are not, and are said in the warning colour.
  const onlyOnPhone = stillOpen.some((l) => l.status.tone === "queued" || l.status.tone === "warn");
  useWarnBeforeLeaving(unsent);

  /** A copy this phone kept from before: said to the person only where it is NOT what the server holds (as on the player's card). */
  const fitted = (rec: Strokes) => Array.from({ length: holes }, (_, i) => rec[i] ?? null);
  const recoveredDiffers = (id: string, rec: Strokes) => cardRevision(fitted(rec)) !== cardRevision(readRef.current[id] ?? blank());
  useEffect(() => {
    // Nothing to decide: drop it rather than leave a stale key on the phone.
    for (const id of queueIds) {
      const rec = queueState[id]?.recovered;
      if (rec && !recoveredDiffers(id, rec)) queues.current[id]?.clearRecovered();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueState, queueIds]);
  const recoveredId = conflict
    ? undefined
    : queueIds.find((id) => {
        const rec = queueState[id]?.recovered;
        return !!rec && recoveredDiffers(id, rec);
      });


  /**
   * A CASUAL CARD SAVES ITSELF — and only the cards this phone changed.
   *
   * A Save button at the foot of a hole-by-hole card is a round lost the day
   * somebody walks off the 18th without pressing it. So a moment after the
   * last tap, every card that differs from what this phone last sent goes.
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
  const changedIn = (snapshot: Record<string, (number | null)[]>) =>
    players
      .map((p) => p.id)
      .filter(
        (id) =>
          JSON.stringify(snapshot[id] ?? []) !== lastSent.current[id] &&
          (snapshot[id] ?? []).some((s) => s != null) &&
          !isCardLocked(cardStatus[id] ?? ""),
      );
  /**
   * One send at a time, each behind the last, and each asking what has
   * changed only when its turn comes. So a card is never sent twice, and an
   * older copy can never land after a newer one.
   */
  const inFlight = useRef<Promise<unknown>>(Promise.resolve());
  /** The cards as they are on screen now, for a send that outlives the render it began in. */
  const latestCards = useRef(cards);
  /** What the last send made of each card it carried, for the note that follows it. */
  const mergedBy = useRef<Record<string, (number | null)[]>>({});
  const sendChanged = (snapshot: Record<string, (number | null)[]>) => {
    const run = inFlight.current.then(async () => {
      const ids = changedIn(snapshot);
      if (ids.length === 0) return [];
      const cardOf = (id: string) => snapshot[id] ?? new Array(holes).fill(null);
      // ONE request for every card — see `saveScorecards`: a second request
      // sent as the scorer leaves can be aborted, and its card lost.
      try {
        const results = await saveScorecards(
          stageId,
          ids.map((id) => ({ playerId: id, strokes: cardOf(id), read: readRef.current[id] ?? new Array(holes).fill(null) })),
        );
        const failed: Array<{ id: string; why: string }> = [];
        for (const r of results) {
          if (r.ok) {
            // What was sent, unless the server's card brought in holes this phone had not seen.
            const merged = r.stored ? adoptStored(latestCards.current[r.playerId] ?? [], cardOf(r.playerId), r.stored) : cardOf(r.playerId);
            lastSent.current[r.playerId] = JSON.stringify(r.stored ?? cardOf(r.playerId));
            if (r.stored) {
              readRef.current[r.playerId] = r.stored;
              mergedBy.current[r.playerId] = merged;
              setCards((prev) => (JSON.stringify(prev[r.playerId] ?? []) === JSON.stringify(merged) ? prev : { ...prev, [r.playerId]: merged }));
            }
          } else {
            if (r.theirs) setConflict({ id: r.playerId, theirs: r.theirs });
            failed.push({ id: r.playerId, why: r.error ?? "It didn't save — try again." });
          }
        }
        return failed;
      } catch (err) {
        const why = err instanceof Error && err.message ? err.message : "It didn't save — try again.";
        return ids.map((id) => ({ id, why }));
      }
    });
    inFlight.current = run.catch(() => undefined);
    return run;
  };
  // Leaving inside the 600ms — or while a save is still going — sends what
  // is left then. See `useSaveBeforeLeaving`.
  useEffect(() => {
    latestCards.current = cards;
  }, [cards]);
  useSaveBeforeLeaving(() => {
    if (casual) void sendChanged(latestCards.current);
  });
  useEffect(() => {
    if (!casual || pending) return;
    const now = JSON.stringify(cards);
    if (refused.current === now) return;
    if (changedIn(cards).length === 0) return;
    const timer = window.setTimeout(() => {
      startTransition(async () => {
        mergedBy.current = {};
        const failed = await sendChanged(cards);
        const after = JSON.stringify({ ...cards, ...mergedBy.current });
        refused.current = failed.length ? after : "";
        const named = (id: string) => players.find((p) => p.id === id)?.name ?? "A card";
        setSaved({
          text: failed.length ? failed.map((f) => `${named(f.id)}: ${f.why}`).join(" ") : "Saved.",
          cards: after,
          playerId,
        });
      });
    }, 600);
    return () => window.clearTimeout(timer);
    // `retry` re-arms it after a refusal; the rest is what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [casual, cards, pending, retry]);
  const autoFailed = casual && !pending && refused.current !== "" && refused.current === JSON.stringify(cards);

  const toggleListen = () => {
    if (listening) {
      // Stop the recogniser, not just the button — see `dictation.test.ts`.
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setListening(false);
      return;
    }
    const started = startDictation({
      onTranscript: (transcript) => {
        const startIndex = Math.max(0, strokes.findIndex((s) => s == null));
        const parsed = parseStrokesTranscript(transcript, pars.slice(0, holes), startIndex === -1 ? 0 : startIndex);
        if (parsed.length) {
          const next = [...strokes];
          parsed.forEach((v, i) => { next[startIndex + i] = v; });
          setCards((prev) => ({ ...prev, [playerId]: next }));
          setListenHint(`Heard: “${transcript}” — filled ${parsed.length} hole${parsed.length === 1 ? "" : "s"}. Review and Save.`);
        } else {
          setListenHint(`Heard: “${transcript}” — didn’t catch any scores, try again.`);
        }
        setListening(false);
      },
      onError: () => {
        setListenHint("Didn’t catch that — try again or type it.");
        setListening(false);
      },
      onEnd: () => setListening(false),
    });
    if (!started) {
      setListenHint("Voice entry isn’t supported in this browser — type the scores instead.");
      return;
    }
    recognitionRef.current = started;
    setListening(true);
    setListenHint("Listening…");
  };

  if (!player) {
    return (
      <div className="card elev-sm">
        <span className="text-muted" style={{ fontSize: 13 }}>
          No confirmed players yet — add them on the <Link href="/registration">Entries</Link> screen.
        </span>
      </div>
    );
  }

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
      onReading={(rows) =>
        setCards((prev) => {
          const next = { ...prev };
          for (const { playerId: id, strokes } of rows) {
            // Merge rather than replace: a hole the reader could not
            // make out must not wipe a score already typed in by hand.
            const current = next[id] ?? new Array(holes).fill(null);
            next[id] = current.map((existing, i) => strokes[i] ?? existing ?? null);
          }
          return next;
        })
      }
    />
  );

  // On a casual round's hole view the card IS the group: whose card the picker
  // chooses, and that one player's totals, describe nobody in particular —
  // each row carries its own "+1 thru 7".
  const onePlayerHead = !casual || view === "card";

  return (
    // A casual round's hole view is not framed twice: the hole card is the card.
    <div className={casual && view === "hole" ? undefined : "card elev-sm"}>
      {/* One queue per player this phone keeps a card for (never one per player of the field): see `StaffCardQueue`. */}
      {queueIds.map((id) => (
        <StaffCardQueue
          key={id}
          stageId={stageId}
          playerId={id}
          drawnFrom={readRef.current[id] ?? null}
          outgoing={outbox[id]}
          readOf={(pid) => readRef.current[pid] ?? blank()}
          answer={answerQueued}
          refusedBy={refusedForLock}
          report={reportQueue}
          registry={queues}
        />
      ))}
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
          <select id={`${stageId}-entry-player`} className="input" value={playerId} onChange={(e) => setPlayerId(e.target.value)}>
            {absentPlayers.length === 0 ? (
              players.map((p) => (
                <option key={p.id} value={p.id}>{p.name} ({roundFigureLabel(p, playsOff[p.id])})</option>
              ))
            ) : (
              <>
                <optgroup label="Playing this round">
                  {presentPlayers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({roundFigureLabel(p, playsOff[p.id])})</option>
                  ))}
                </optgroup>
                <optgroup label="Marked out this week">
                  {absentPlayers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({roundFigureLabel(p, playsOff[p.id])})</option>
                  ))}
                </optgroup>
              </>
            )}
          </select>
          {player?.absent && (
            <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.45 }}>
              <Icon name="warning-circle" /> {player.name} is marked out for this round. Entering a card
              here still counts it — change who is playing on the{" "}
              <Link href="/foursomes">Tee sheet</Link> if they did play.
            </p>
          )}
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
                {t === "gross"
                  ? card.gross || "—"
                  : !card.played
                    ? "—"
                    : t === "net"
                      ? card.net
                      : t === "toPar"
                        ? toParText(card.toPar)
                        : card.points}
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {/* The whole-card dictation is not on a casual round: its card is kept a
          hole at a time, and the mic beside the hole ("Bea five, me four") is
          the one that fits that. */}
      {readOnlyBecause && (
        <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.45 }}>
          <Icon name="lock-simple" /> {readOnlyBecause}
        </p>
      )}
      <fieldset disabled={!!readOnlyBecause} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      {!casual && (
        <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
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
      )}

      {/* Two windows onto one card. The grid is for a desk and a stack of
          returned cards; the hole view is for a phone on the course. Both write
          to the same state, so switching never loses a score.

          A casual round offers the other window from the foot of the card
          instead — it opens on the hole and nearly always stays there. */}
      {!casual && (
      <div style={{ display: "flex", gap: 6, marginTop: 14 }}>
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

      {view === "hole" ? (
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
            cards={cards}
            pars={pars}
            yards={yards}
            strokeIndex={strokeIndex}
            holes={holes}
            firstHole={firstHole}
            meId={meId && cardPlayers.some((p) => p.id === meId) ? meId : undefined}
            voice={casual}
            dense={casual}
            onSet={(pid, i, v) =>
              setCards((prev) => {
                const next = [...(prev[pid] ?? new Array(holes).fill(null))];
                next[i] = v;
                return { ...prev, [pid]: next };
              })
            }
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
          shotsPerHole={Array.from({ length: holes }, (_, i) => shotsByPlayer[playerId]?.[i] ?? 0)}
          onSet={(i: number, v: number | null) => setCards((prev) => {
            const next = [...(prev[playerId] ?? new Array(holes).fill(null))];
            next[i] = v;
            return { ...prev, [playerId]: next };
          })}
        />
      </div>
      )}

      {/* ONE chooser at ONE position (as on the player's card): a flip between the two situations must update it in
          place, not unmount one and mount the other under a press. */}
      {(conflict || recoveredId) && (() => {
        const id = (conflict?.id ?? recoveredId) as string;
        const rec = queueState[id]?.recovered;
        return (
        <div style={{ margin: "12px 0" }}>
          <p className="text-muted" style={{ fontSize: 13, margin: "0 0 6px" }}>{nameOf(id)}</p>
          <CardConflict
            kind={conflict ? "opened" : "recovered"}
            mine={conflict ? cards[id] ?? [] : fitted(rec ?? [])}
            theirs={conflict ? conflict.theirs : readRef.current[id] ?? blank()}
            pars={pars}
            firstHole={firstHole}
            busy={pending}
            onKeepMine={() => {
              if (!conflict) {
                // Holes this phone kept that the server never saw: straight back into the queue.
                const mine = fitted(rec ?? []);
                setCards((prev) => ({ ...prev, [id]: mine }));
                queues.current[id]?.clearRecovered();
                sendCard(id, mine);
                return;
              }
              // Adopt their card as what was read, so the next write is no longer
              // stale, then send ours over it. The destructive choice, only ever
              // reached by somebody pressing "Keep mine".
              readRef.current[conflict.id] = conflict.theirs;
              setConflict(null);
              if (casual) {
                refused.current = "";
                setRetry((n) => n + 1);
              } else sendCard(conflict.id, cards[conflict.id] ?? blank());
            }}
            onTakeTheirs={() => {
              if (!conflict) {
                // The card on screen is the one the server holds; nothing is left to send.
                queues.current[id]?.settle(readRef.current[id] ?? blank());
                return;
              }
              // Their card is what this screen holds; the server already has it.
              const theirs = Array.from({ length: holes }, (_, i) => conflict.theirs[i] ?? null);
              readRef.current[conflict.id] = theirs;
              lastSent.current[conflict.id] = JSON.stringify(theirs);
              setCards((prev) => ({ ...prev, [conflict.id]: theirs }));
              setConflict(null);
              refused.current = "";
              queues.current[conflict.id]?.settle(theirs);
            }}
          />
        </div>
        );
      })()}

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
      ) : (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--color-divider)", flexWrap: "wrap", gap: 8 }}>
        <span className="text-muted" style={{ fontSize: 13 }}>
          {progressLine(card, holes)}
          {saveNote && (
            <>
              {" · "}
              <span role="status" aria-live="polite">{saveNote}</span>
            </>
          )}
        </span>
        <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
          <Icon name="check" /> Save scorecard
        </button>
        {/* WHERE THE SCORES HAVE GOT TO, from each card's own queue. Not derived from the typing: it stays until the
            club has them, in the warning colour while they are only on this phone, and says "Saved." only then. */}
        {(keptNote || lockNote) && (
          <p
            role="status"
            aria-live="polite"
            data-staff-card-status={unsent ? "unsent" : "saved"}
            style={{
              flexBasis: "100%",
              margin: 0,
              fontSize: 14,
              lineHeight: 1.45,
              color: onlyOnPhone || lockNote ? "var(--color-warning)" : "var(--color-neutral-400)",
              fontWeight: onlyOnPhone || lockNote ? 600 : undefined,
            }}
          >
            {[keptNote, lockNote].filter(Boolean).join(" ")}
          </p>
        )}
      </div>
      )}

      {/* Another way to get a card in without typing it. It fills the grid
          above and does not save; the submit is still what writes anything.

          BELOW the card, not above it (2026-10-04). Walked at 393px it sat
          between a player on the first tee and hole 1's buttons — a locked
          "coming soon" panel taking most of a screen of scrolling on every
          visit. A returned card photographed at the desk is read after the
          round, so here is where it is reached for anyway. */}
      {/* Not on a casual round: it is scored on the phone, and reading a
          returned paper card is a desk's job a friendly does not have. */}
      {cardPlayers.length > 0 && photoFolded && !casual && (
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
      {cardPlayers.length > 0 && !photoFolded && !casual && <div style={{ marginTop: 14 }}>{photoReader}</div>}
      </fieldset>
    </div>
  );
}
