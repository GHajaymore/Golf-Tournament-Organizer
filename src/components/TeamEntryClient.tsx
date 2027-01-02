"use client";
import { indexLabel } from "@/lib/domain/handicap-label";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { saveTeamScorecard, saveTeamScorecards } from "@/app/actions/tournament";
import { ScoreCell } from "@/components/ScorecardTable";
import { HoleByHoleCard } from "@/components/HoleByHoleCard";
import { Icon } from "@/components/Icon";
import { useSaveBeforeLeaving } from "@/components/useSaveBeforeLeaving";
import { useKeptTyping } from "@/components/useKeptTyping";
import { NotSavedYet } from "@/components/NotSavedYet";
import { CardConflict } from "@/components/CardConflict";
import { bringIntoView } from "@/lib/bring-into-view";
import { bringToTop, useOpenedOnEntry } from "@/components/entry/open-on-entry";
import { ChangedOnCards } from "@/components/ChangedHole";
import { useSaidOverCards } from "@/components/useSaidOver";
import { cardCame, cardChosen, cardGoes, firstDrawn, foundHere, orderOnCard, theirsChosen, type CardOnSave, type SaveAnswer, type SaveCameTo, type SaveGone } from "@/lib/domain/card-saves";
import { holesNamed, holeNumber } from "@/lib/domain/hole-number";
import { askedAbout, sameHole, twoAnswers, type CardCell } from "@/lib/domain/card-write";
import { pressesOnACard, type PressesOnACard } from "@/lib/domain/page-presses";
import type { OrderAnswer } from "@/lib/domain/save-order";
import { cardToSend, notOkAnswer, thrownAnswer } from "@/lib/domain/club-card";
import { clubSinceWords, notSavedWords, putBack, saidAtTheDesk } from "@/lib/domain/kept-typing";
import { noSignal, NO_SIGNAL_WORDS } from "@/lib/domain/pending-card";
import { drawSaidInOnePress } from "@/lib/domain/draw-said-in-one-press";
import { reasonsNotSaved, scoreRefusalWords } from "@/lib/domain/score-refusal";
import { playsOffWords } from "@/lib/round-allowance";
import Link from "@/components/RoomLink";

/**
 * The cards scored together on the hole view: everybody in one MATCH (both
 * sides of a four-ball), or one side where a round has no opponent.
 *
 * Each match arrives twice — once per side, each listing its own cards — so
 * grouping by match id puts all four players of a four-ball on one hole.
 */
export function holeGroups(teams: TeamEntryRow[]): Array<{
  key: string;
  label: string;
  rows: Array<{ team: TeamEntryRow; card: TeamCardRow }>;
}> {
  const byKey = new Map<string, { key: string; label: string; rows: Array<{ team: TeamEntryRow; card: TeamCardRow }> }>();
  for (const team of teams) {
    const key = team.matchId || `team:${team.teamId}`;
    const group =
      byKey.get(key) ??
      { key, label: team.opponentName ? `${team.teamName} v ${team.opponentName}` : team.teamName, rows: [] };
    for (const card of team.cards) group.rows.push({ team, card });
    byKey.set(key, group);
  }
  return [...byKey.values()];
}

export interface TeamCardRow {
  /** Empty where the side shares one ball. */
  playerId: string;
  playerName: string;
  handicap: number;
  /** ghin | manual | none. 'none' is no claimed figure — see indexLabel. */
  handicapSource?: string | null;
  handicapType?: string | null;
  /** What this player's own ball plays off (`TeamMemberView.playing`); absent on a side's one card. */
  playing?: number | null;
  /** In a match: the strokes this card receives off the lowest handicap in it (`matchStrokesCount`). */
  received?: number | null;
  /**
   * Handicap strokes this card receives, hole by hole.
   *
   * Allocated on the SERVER by the same `allocatedStrokes` the side's score
   * is aggregated with, so the dots and the net beneath them cannot disagree.
   * Optional so a caller that has not been taught to send them renders exactly
   * as it did — with no Shots row rather than a wrong one.
   */
  shots?: number[];
  strokes: (number | null)[];
  /** Per hole, this ball picked up, where the round offers it. See `TeamScorecard.pickedUp`. */
  pickedUp?: boolean[];
  /** The club's write number for this card as it was drawn (`domain/save-order.ts`). Absent: the page was not told it. */
  writeNo?: number;
}

export interface TeamEntryRow {
  teamId: string;
  teamName: string;
  /** Empty for a team stroke-play round with no opponent. */
  matchId: string;
  opponentName?: string;
  playingHandicap: number;
  /** The lowest handicap in the match the strokes come off; absent on a medal round. */
  matchLow?: number | null;
  /** A gross match: nobody gives or receives a stroke, so the row says that and names no handicap the match is played off. */
  levelMatch?: boolean;
  /** The card this match is on, where it is not the round's: its own course or its own nine. Absent: the round's. */
  own?: { name: string; pars: number[]; strokeIndex: number[]; firstHole: number };
  cards: TeamCardRow[];
  /** Running side score, computed server-side from the saved cards. */
  grossTotal: number;
  netTotal: number;
  /** False where the net cannot be worked (a hole with no stroke index): the row says "–". Absent is known. */
  netKnown?: boolean;
  played: number;
  /**
   * The match as the players kept it hole by hole on a round code — "Oaks 2 up
   * with 4 to play" — or "" where nobody has. Said where the strokes would be
   * when there are none, so a match in play does not read "No score yet".
   */
  matchLine?: string;
  /** Who conceded or did not turn up, in words, and as a save says whose this screen showed (`concessionMark`). Absent where nobody did. */
  concededLine?: string;
  concession?: string;
  /** The holes the side has no score on because its balls were picked up (`noSideScoreWords`); "" or absent where none. */
  noScore?: string;
}

/**
 * Out, In and Tot — the columns you check against the paper card.
 *
 * Every other scorecard in the app carries them; this one did not, so a side
 * reading their own card had to add nine numbers in their head to compare it
 * with the one in their pocket. On a nine-hole round there is no front and
 * back to split, so only the total is shown — the same rule `ScorecardTable`
 * follows.
 */
function totalOf(values: Array<number | null | undefined>, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i += 1) n += values[i] ?? 0;
  return n;
}

export function TeamEntryClient({
  stageId,
  round,
  teams,
  pars,
  strokeIndex,
  note,
  holes,
  firstHole = 1,
  pickUp = false,
  casual = false,
  isStaff = false,
  meId,
}: {
  /** The round, so what is typed here and not saved is kept on this device for this round and no other. */
  stageId: string;
  /**
   * A CASUAL ROUND'S SIDES (2026-10-06), on its one screen: opens on the hole
   * at every width, saves itself a moment after each tap — only the cards this
   * phone changed — and offers the full card from its foot. The round screen's
   * own heading says what the format is, so the note under it goes too.
   */
  casual?: boolean;
  /** Staff are at it: a card the club cleared since is not said to be theirs (`saidAtTheDesk`). */
  isStaff?: boolean;
  /** The person holding the phone, for the mic's "me". See `HoleByHoleCard`. */
  meId?: string;
  /**
   * A ball can be PICKED UP (`sideTakesPickUps`): in a match, where a side with
   * every ball picked up has conceded the hole (Rule 3.2b), and on a stroke
   * round where each partner plays their own ball, where it has no score. The
   * control appears on no card that is the side's one ball in stroke play.
   */
  pickUp?: boolean;
  /** The course's number for the first hole on the round's card — 10 on a back nine. */
  firstHole?: number;
  round: string;
  teams: TeamEntryRow[];
  pars: number[];
  strokeIndex: number[];
  /**
   * What this round is written down as, from `teamEntryNote`.
   *
   * Passed in rather than worked out here, because the answer depends on the
   * committee's setting as well as the format, and this screen deciding it
   * separately is exactly how it came to ignore that setting.
   */
  note: string;
  holes: number;
}) {
  const [pending, startTransition] = useTransition();
  /**
   * The two nines, and whether there are two.
   *
   * A nine-hole round has no front and back to split, so it carries only a
   * total — the same rule `ScorecardTable` follows, and the reason these are
   * derived once rather than at each row.
   */
  const isEighteen = holes > 9;
  const front = Array.from({ length: Math.min(9, holes) }, (_, i) => i);
  const back = Array.from({ length: Math.max(0, holes - 9) }, (_, i) => i + 9);
  /** What each save of the last press did to a knockout's draw (`said`, for staff alone), in order, and whose card it was: one corrected in a closed round. */
  const [ofTheDraw, setOfTheDraw] = useState<{ key: string; said: string }[]>([]);
  /** All of it as that one press says it, and the last card that had words: the card view says it there. */
  const drawSaid = drawSaidInOnePress(ofTheDraw.map((x) => x.said));
  const drawSaidOf = ofTheDraw.filter((x) => x.said !== "").at(-1)?.key;
  const [draft, setDraft] = useState<Record<string, (number | null)[]>>(() => {
    const seed: Record<string, (number | null)[]> = {};
    for (const t of teams) {
      for (const c of t.cards) {
        seed[`${t.teamId}:${t.matchId}:${c.playerId}`] = [...c.strokes];
      }
    }
    return seed;
  });

  /**
   * Identity of one card on this screen.
   *
   * The match id is part of it, and has to be: in a team round robin a side
   * plays several matches, so the same team appears more than once. Keying on
   * team and player alone made those rows share draft state — a score typed
   * against one opponent appeared against the other — and gave React duplicate
   * keys into the bargain.
   */
  const keyFor = (teamId: string, matchId: string, playerId: string) =>
    `${teamId}:${matchId}:${playerId}`;

  /** Which holes each card picked up on, as the server has them and as edited. */
  const [picks, setPicks] = useState<Record<string, boolean[]>>(() => {
    const seed: Record<string, boolean[]> = {};
    for (const t of teams) {
      for (const c of t.cards) {
        seed[`${t.teamId}:${t.matchId}:${c.playerId}`] = Array.from({ length: holes }, (_, h) => c.pickedUp?.[h] === true);
      }
    }
    return seed;
  });
  /** The cards and pick-ups as of this instant: a save's answer may come between a press and the render that shows it. */
  const latest = useRef({ draft, picks });

  /**
   * ONE CARD, HOLE BY HOLE: its strokes, or "P" where the ball was picked up (`CardCell`). What is on the screen, and what
   * the club is known to have, with the card's own numbered saves (`CardOnSave`): every save names the second, so the server writes only the holes changed
   * here and a hole another phone saved since survives (`writeTeamCard`). It moves on with each answer.
   *
   * A SIDE DRAWN WHILE THIS CARD WAS OPEN has no typing here, so it is shown, and read, as the page drew it. The first tap
   * or save on it keeps the two TOGETHER (`hold`): its typing began blank over a read that had its scores, and one tap
   * wiped the side's card at the club (19 Dec 2026).
   */
  const everyCard = teams.flatMap((t) =>
    t.cards.map((c) => ({ key: keyFor(t.teamId, t.matchId, c.playerId), who: c.playerId ? c.playerName : t.teamName, t, c })),
  );
  /** The screen's cards and pick-ups at one moment — see `sendChanged`. */
  type Snapshot = { draft: typeof draft; picks: typeof picks };
  const cardOf = (key: string) => everyCard.find((x) => x.key === key)?.c;
  const strokesIn = (s: Snapshot, key: string): (number | null)[] => s.draft[key] ?? cardOf(key)?.strokes ?? new Array(holes).fill(null);
  const picksIn = (s: Snapshot, key: string): boolean[] =>
    s.picks[key] ?? Array.from({ length: holes }, (_, h) => cardOf(key)?.pickedUp?.[h] === true);
  const picksFor = (key: string): boolean[] => picksIn({ draft, picks }, key);
  const cellsIn = (s: Snapshot, key: string): CardCell[] => {
    const [strokes, up] = [strokesIn(s, key), picksIn(s, key)];
    return Array.from({ length: holes }, (_, h) => (pickUp && up[h] ? "P" : (strokes[h] ?? null)));
  };
  /** The card as the page drew it, whatever is typed here. */
  const drawnAs = (key: string): CardCell[] => cellsIn({ draft: {}, picks: {} }, key);
  const cardOn = (t: TeamEntryRow | undefined) => t?.own ?? { name: "", pars, strokeIndex, firstHole };
  const cardSaves = useRef<Record<string, CardOnSave<CardCell>>>(Object.fromEntries(everyCard.map(({ key }) => [key, firstDrawn<CardCell>(drawnAs(key))])));
  const savesOf = (key: string): CardOnSave<CardCell> => cardSaves.current[key] ?? firstDrawn<CardCell>(drawnAs(key));
  /** One card against the club's: what a save names as read, and the holes still to go. */
  const toSend = (key: string, cells: readonly CardCell[]) => cardToSend<CardCell>(cells, savesOf(key).club);
  /** THE PRESSES ON EACH CARD, in their order (24 Dec 2026), from the number the club said with it: every save says which is the last. */
  const drawnWith = (writeNo: number | undefined) => pressesOnACard<CardCell>({ holes, writeNo, same: (a, b) => sameHole(a, b) });
  const [presses] = useState(() => new Map<string, PressesOnACard<CardCell>>(everyCard.map(({ key, c }) => [key, drawnWith(c.writeNo)])));
  const pressesOf = (key: string): PressesOnACard<CardCell> => {
    const theirs = presses.get(key) ?? drawnWith(cardOf(key)?.writeNo);
    presses.set(key, theirs);
    return theirs;
  };
  // After every drawing of this screen: what came in on a card is there to be read from now.
  useLayoutEffect(() => presses.forEach((theirs) => theirs.onScreen()));
  /** The presses here that are not on the card, each until that hole is pressed again. */
  const changedSince = useSaidOverCards((key) => cellsIn({ draft, picks }, key));
  /** From here this screen keeps the card: what it shows, what it has read of it, and the number it was drawn with, all as drawn now. */
  const hold = (key: string) => {
    if (cardSaves.current[key]) return;
    pressesOf(key);
    const [strokes, up] = [strokesIn(latest.current, key), picksIn(latest.current, key)];
    cardSaves.current[key] = firstDrawn<CardCell>(drawnAs(key));
    latest.current = { draft: { ...latest.current.draft, [key]: strokes }, picks: { ...latest.current.picks, [key]: up } };
    setDraft((d) => ({ ...d, [key]: d[key] ?? strokes }));
    setPicks((p) => ({ ...p, [key]: p[key] ?? up }));
  };
  /**
   * Put a card on the screen as of this instant, over whatever has been typed since the render. `chosen`: it is the club's, and these are
   * the holes the person has just answered about. Null: it is not (a copy found here, or an answer that moves nothing).
   */
  const showCells = (key: string, next: (now: CardCell[]) => readonly CardCell[], chosen: readonly number[] | null) => {
    const now = cellsIn(latest.current, key);
    const cells = next(now);
    if (chosen) pressesOf(key).drawnOver(now, cells, chosen);
    if (cells.every((v, h) => v === now[h])) return;
    // Worked out here and not inside the setters: those run at the next render, and by then `latest` may hold the screen as it
    // was. A second card put back when the page opened came back blank that way, and its copy was then taken off the device.
    const strokes = cells.map((v) => (typeof v === "number" ? v : null));
    const up = cells.map((v) => v === "P");
    latest.current = { draft: { ...latest.current.draft, [key]: strokes }, picks: { ...latest.current.picks, [key]: up } };
    setDraft((d) => ({ ...d, [key]: strokes }));
    setPicks((p) => ({ ...p, [key]: up }));
  };
  /**
   * The saves refused over somebody else's change, asked about one after the other: whose card, and what the server holds
   * now. Nothing was written. With room for one, the second took the place of the first (see `StrokePlayEntry`).
   */
  const [conflicts, setConflicts] = useState<{ key: string; theirs: CardCell[]; /** The holes the club named, by index. */ disputed: number[] }[]>([]);
  /**
   * Per card, the score the club holds under one put back as typed (`clubSinceWords`). It stands until the club has the card, its
   * own is taken in here, or the person chooses: a save that was lost or refused has settled nothing, and Clear scores would take it.
   */
  const [clubSince, setClubSince] = useState<Record<string, string>>({});
  const settled = (key: string) => setClubSince((said) => (said[key] ? { ...said, [key]: "" } : said));
  const noQuestion = (key: string) => {
    setConflicts((asked) => asked.filter((c) => c.key !== key));
    settled(key);
  };
  const askWhich = (key: string, theirs: CardCell[], disputed: number[]) => {
    const question = { key, theirs, disputed };
    setConflicts((asked) => (asked.some((c) => c.key === key) ? asked.map((c) => (c.key === key ? question : c)) : [...asked, question]));
  };
  /** The club's card as this screen draws one: a "P" only where the round offers it. */
  const drawn = (card: readonly CardCell[]): CardCell[] => Array.from({ length: holes }, (_, h) => (card[h] === "P" && !pickUp ? null : (card[h] ?? null)));
  /**
   * The answer to one save, for the card it was asked about: what that card knows, and what the screen shows (`cardCame`). `res`:
   * what the club said of the order of the presses, where it answered. Answers with the holes still to be asked about, which are not
   * always all it named.
   */
  const came = (key: string, save: SaveGone<CardCell>, answer: SaveAnswer<CardCell>, res: OrderAnswer = {}): { then: SaveCameTo; disputed: number[] } => {
    const { writeNo } = res;
    const named = holesNamed(res.disputed, holes);
    const theirs = answer.is === "taken" ? undefined : answer.theirs;
    const readStill = (hole: number) => theirs !== undefined && sameHole(save.read[hole] ?? null, theirs[hole] ?? null);
    const disputed =
      save.n < savesOf(key).answered
        ? named
        : pressesOf(key).answered(save.from, answer.is === "taken" ? { taken: true, writeNo } : { taken: false, writeNo, ...(named.length > 0 ? { disputed: named } : {}), readStill });
    const said: SaveAnswer<CardCell> = answer.is === "taken" ? { ...answer, notIn: holesNamed(res.notIn, holes) } : { ...answer, disputed };
    const { card, show, then, over } = cardCame<CardCell>(savesOf(key), save, said, cellsIn(latest.current, key));
    cardSaves.current[key] = card;
    showCells(key, show, then === "saved" || then === "again" ? [] : null);
    changedSince.add(key, over);
    return { then, disputed };
  };
  /** An answer, not a throw: the holes another phone saved appear, and a hole both changed is asked about. */
  const heard = (key: string, save: SaveGone<CardCell>, res: { ok: boolean; mayHold?: boolean; stored?: CardCell[]; theirs?: CardCell[] } & OrderAnswer): SaveCameTo => {
    const theirs = res.theirs && drawn(res.theirs);
    const { then, disputed } = came(key, save, res.ok ? { is: "taken", stored: drawn(res.stored ?? [...save.sent]) } : { is: notOkAnswer(res).is, theirs }, res);
    // Saved: a question still open was answered by what was typed since.
    if (then === "saved") noQuestion(key);
    if (then === "again") settled(key);
    if (then === "ask" && theirs) askWhich(key, theirs, disputed);
    return then;
  };

  /** Typed and not saved stays on this device, and is back on the card after a reload (`useKeptTyping`). */
  const { notSaved, kept, keepNow } = useKeptTyping({
    stageId,
    ids: everyCard.map((x) => x.key),
    cards: everyCard.map(({ key }) => ({
      id: key,
      now: cellsIn({ draft, picks }, key),
      ...savesOf(key).club,
      from: () => orderOnCard<CardCell>(savesOf(key), pressesOf(key), cellsIn({ draft, picks }, key)),
    })),
    found: (copies) => {
      for (const { id, kept } of copies) {
        const club = savesOf(id).club.read;
        const back = putBack(kept, club, holes);
        if (!back) continue;
        hold(id);
        cardSaves.current[id] = foundHere<CardCell>(savesOf(id), { ...back, unheard: kept.unheard ?? null });
        showCells(id, () => back.cells, null);
        // Its presses are this card's from here, exactly as they were made. A copy that says none goes with none.
        pressesOf(id).takeUp(kept.from, kept.cells);
        const card = everyCard.find((x) => x.key === id);
        const since = clubSinceWords(card?.who ?? "A card", back, club, cardOn(card?.t).firstHole);
        if (since) setClubSince((said) => ({ ...said, [id]: since }));
      }
    },
  });
  /**
   * A save goes: what it carries, its number, and what it NAMES as read: with an order, what the person had seen (`readAsSeen`). Until it
   * is answered the club may hold it.
   */
  const going = (key: string, sent: CardCell[]): { save: SaveGone<CardCell>; named: CardCell[] } => {
    hold(key);
    const { card, save } = cardGoes<CardCell>(savesOf(key), sent, orderOnCard<CardCell>(savesOf(key), pressesOf(key), sent));
    cardSaves.current[key] = card;
    keepNow({ id: key, now: sent, ...card.club, from: () => save.from });
    return { save, named: save.from ? pressesOf(key).readAsSeen(save.read) : save.read };
  };
  /**
   * THE CARDS THE CLUB DID NOT TAKE, each with whose it is and the reason, beside the button that sends it; it stood at the top of
   * the screen, with no name on one card's refusal. A reason stands while its card has something not saved, whoever is on the
   * screen, and the next save of that card answers it. `stays`: nothing was left to send, so only that save takes it off.
   */
  type Refusal = { key: string; who: string; why: string; stays: boolean };
  const [refusals, setRefusals] = useState<Refusal[]>([]);
  const refusalsNow = refusals.filter((r) => r.stays || notSaved.some((c) => c.id === r.key));
  const refusal = (key: string, who: string, sent: CardCell[], why: string): Refusal => ({ key, who, why, stays: toSend(key, sent).waits.length === 0 });
  const thrownWhy = (err: unknown) => (noSignal(err) ? NO_SIGNAL_WORDS : scoreRefusalWords(err) || "not saved");
  /**
   * One card, saved on its own account; null where the club has it. A save refused over nothing but this screen's own earlier
   * score goes once more here, never a second time (`cardCame`).
   */
  const saveOne = async (x: (typeof everyCard)[number], sent: CardCell[], goneAgain = false): Promise<Refusal | null> => {
    const { key, who, t, c } = x;
    const { save, named } = going(key, sent);
    try {
      const strokes = sent.map((v) => (typeof v === "number" ? v : null));
      const res = await saveTeamScorecard(t.teamId, c.playerId, t.matchId, strokes, pickUp ? sent.map((v) => v === "P") : undefined, named, t.concession, save.from);
      const then = heard(key, save, res);
      const { said } = res;
      if (res.ok && said !== undefined) setOfTheDraw((before) => [...before, { key, said }]);
      if (then === "again" && !goneAgain) return saveOne(x, cellsIn(latest.current, key), true);
      return then === "saved" ? null : refusal(key, who, sent, saidAtTheDesk(res, res.error ?? "not saved", isStaff));
    } catch (err) {
      came(key, save, thrownAnswer(err));
      return refusal(key, who, sent, thrownWhy(err));
    }
  };
  /** The cards the last save did get in, said by name while another was refused: never a bare "Saved." then. */
  const [taken, setTaken] = useState<string[]>([]);
  const takenNow = refusalsNow.length > 0 ? everyCard.filter((x) => taken.includes(x.key) && !notSaved.some((c) => c.id === x.key)).map((x) => x.who) : [];
  /** One card's save, pressed on its own or sent by an answer: its reason is replaced, and the others' stand. */
  const answeredOne = (key: string, refused: Refusal | null) => {
    setRefusals((said) => [...said.filter((r) => r.key !== key), ...(refused ? [refused] : [])]);
    setTaken(refused ? [] : [key]);
  };
  const refusedLine = (said: Refusal[]) =>
    said.length > 0 && (
      <p role="alert" data-not-taken style={{ margin: 0, fontSize: 14, lineHeight: 1.45, fontWeight: 600, color: "var(--color-danger)" }}>
        {reasonsNotSaved(said).join(" ")}
      </p>
    );
  /** What that did to the draw, said whatever became of the other cards: this one is in. Never with "Saved." while one is not. */
  const drawLine = (key?: string) =>
    drawSaid !== "" && (key === undefined || drawSaidOf === key) && (
      <p role="status" data-draw-said="" style={{ fontSize: 14, lineHeight: 1.45, margin: 0, overflowWrap: "anywhere" }}>
        {refusalsNow.length > 0 || notSaved.length > 0 ? drawSaid : `Saved. ${drawSaid}`}
      </p>
    );
  /** Somebody gave this hole its score, or picked up: numbered here, in the handler of the press. */
  const pressed = (key: string, hole: number, value: CardCell) => {
    hold(key);
    pressesOf(key).pressed(hole, value);
    changedSince.pressed(key, hole);
  };
  /** Out of the hole has no score on it, and a pick-up taken off leaves none: never one that was drawn in its place since. */
  const setPick = (key: string, hole: number, on: boolean) => {
    pressed(key, hole, on ? "P" : null);
    // As of this instant too: the box of a hole picked up says it is taken off, and then what was typed, in the one press (`ScoreCell`).
    const { draft: strokes, picks: up } = latest.current;
    latest.current = {
      draft: { ...strokes, [key]: strokesIn(latest.current, key).map((v, h) => (h === hole ? null : v)) },
      picks: { ...up, [key]: picksIn(latest.current, key).map((is, h) => (h === hole ? on : is)) },
    };
    setPicks((p) => {
      const next = [...(p[key] ?? new Array(holes).fill(false))];
      next[hole] = on;
      return { ...p, [key]: next };
    });
    setDraft((d) => {
      const next = [...(d[key] ?? new Array(holes).fill(null))];
      next[hole] = null;
      return { ...d, [key]: next };
    });
  };

  /** Already parsed — `ScoreCell` does that, through `parseStroke`. */
  const setHole = (key: string, hole: number, value: number | null) => {
    // Emptied by somebody who cannot have read what was drawn there: empty, over a pick-up of somebody else's too.
    if (value === null && pressesOf(key).seenOn(hole)) return setPick(key, hole, false);
    // A pick-up stands until a score is typed over it.
    const up = picksIn(latest.current, key)[hole];
    pressed(key, hole, value ?? (pickUp && up ? "P" : null));
    setDraft((d) => {
      const next = [...(d[key] ?? new Array(holes).fill(null))];
      next[hole] = value;
      return { ...d, [key]: next };
    });
    // A score typed onto a hole takes back a pick-up recorded there.
    if (value != null && up) {
      setPicks((p) => {
        const next = [...(p[key] ?? [])];
        next[hole] = false;
        return { ...p, [key]: next };
      });
    }
  };

  /**
   * ONE HOLE AT A TIME, ON A PHONE (2026-10-04). A four-ball at 393px was four
   * eighteen-column grids, each scrolled sideways to the hole being played and
   * each with its own Save button. The hole view puts every card in the match
   * on the hole — both sides, with each player's shots — and saves them
   * together. Grid on a desk, as before; switched on mount for the hydration
   * reason StrokePlayEntry gives.
   */
  const [view, setView] = useState<"hole" | "card">(casual ? "hole" : "card");
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setView("hole");
  }, []);

  /**
   * A CASUAL ROUND'S CARDS SAVE THEMSELVES — the cards this phone changed, and
   * no others, for the reason `StrokePlayEntry` gives: a friend keeping their
   * own card by the round's code must not have it overwritten by this phone's
   * stale copy. A refusal is named and not retried until the card changes or
   * Try again is pressed.
   */
  const allCards = useMemo(
    () => teams.flatMap((t) => t.cards.map((c) => ({ t, c, key: keyFor(t.teamId, t.matchId, c.playerId) }))),
    [teams],
  );
  const refused = useRef("");
  const [retry, setRetry] = useState(0);
  const [autoNote, setAutoNote] = useState<{ text: string; at: string } | null>(null);
  const everything = JSON.stringify([draft, picks]);
  /** The cards with a hole the club may not hold: a score, a score cleared, or one put back after an answer was lost. */
  const changedIn = (s: Snapshot) => allCards.filter(({ key }) => toSend(key, cellsIn(s, key)).waits.length > 0);
  /**
   * One send at a time, each behind the last, and each taking the cards and
   * what this phone has read of them only when its turn comes, as
   * `StrokePlayEntry` does: the two move together (`heard`), so a hole the
   * last answer brought in is never sent back as a blank.
   */
  const inFlight = useRef<Promise<unknown>>(Promise.resolve());
  /** The screen as the last send took it: what its note, or its refusal, is about. */
  const sentAs = useRef("");
  const sendChanged = () => {
    /** Every card with something to send, but for these. `again`: refused over nothing but this phone's own earlier score (`cardCame`). */
    const send = async (but: readonly string[]): Promise<{ failed: { key: string; who: string; why: string }[]; again: { who: string; why: string }[] }> => {
      const failed: { key: string; who: string; why: string }[] = [];
      const again: { who: string; why: string }[] = [];
      const s: Snapshot = latest.current;
      sentAs.current = JSON.stringify([s.draft, s.picks]);
      const sending = changedIn(s)
        .filter(({ key }) => !but.includes(key))
        .map(({ key, t, c }) => ({ key, t, c, who: c.playerId ? c.playerName : t.teamName, ...going(key, cellsIn(s, key)) }));
      if (sending.length === 0) return { failed, again };
      // ONE request for every card — see `saveTeamScorecards`.
      try {
        const results = await saveTeamScorecards(
          sending.map(({ t, c, key, save, named }) => ({
            teamId: t.teamId,
            playerId: c.playerId,
            matchId: t.matchId,
            strokes: strokesIn(s, key),
            pickedUp: pickUp ? picksIn(s, key) : undefined,
            read: named,
            concession: t.concession,
            from: save.from,
          })),
        );
        sending.forEach(({ key, who, save }, i) => {
          const res = results[i];
          const then = res ? heard(key, save, res) : "not saved";
          const why = res ? saidAtTheDesk(res, res.error ?? "not saved", isStaff) : "not saved";
          if (then === "again") again.push({ who, why });
          else if (then !== "saved") failed.push({ key, who, why });
        });
      } catch (err) {
        sending.forEach(({ key, who, save }) => {
          came(key, save, thrownAnswer(err));
          failed.push({ key, who, why: thrownWhy(err) });
        });
      }
      return { failed, again };
    };
    const run = inFlight.current.then(async () => {
      const first = await send([]);
      if (first.again.length === 0) return reasonsNotSaved(first.failed);
      const second = await send(first.failed.map((c) => c.key));
      return reasonsNotSaved([...first.failed, ...second.failed, ...second.again]);
    });
    inFlight.current = run.catch(() => undefined);
    return run;
  };
  // Leaving inside the 600ms — or while a save is still going — sends what
  // is left then. See `useSaveBeforeLeaving`.
  useEffect(() => {
    latest.current = { draft, picks };
  }, [draft, picks]);
  useSaveBeforeLeaving(() => {
    if (casual) void sendChanged();
  });
  useEffect(() => {
    if (!casual || pending || refused.current === everything) return;
    const snapshot = { draft, picks };
    if (changedIn(snapshot).length === 0) return;
    const timer = window.setTimeout(() => {
      startTransition(async () => {
        const failed = await sendChanged();
        const at = sentAs.current;
        refused.current = failed.length ? at : "";
        setAutoNote({ text: failed.length ? `Not saved — ${failed.join("; ")}` : "Saved.", at });
      });
    }, 600);
    return () => window.clearTimeout(timer);
    // `retry` re-arms it after a refusal; the rest is what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [casual, everything, pending, retry]);
  // Only while it is still true of what is on screen.
  const autoShown = autoNote && autoNote.at === everything ? autoNote : null;
  const autoFailed = !!autoShown && autoShown.text !== "Saved.";

  /** A casual card's foot: whether it has saved, and the other window. */
  const casualFoot = (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", paddingTop: 10, borderTop: "1px solid var(--color-divider)" }}>
      <span role="status" aria-live="polite" style={{ fontSize: 14, minWidth: 0, color: autoFailed ? "var(--color-danger)" : "var(--color-neutral-400)" }}>
        {pending ? "Saving…" : autoShown?.text ?? ""}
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
        <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} onClick={() => setView(view === "hole" ? "card" : "hole")}>
          <Icon name={view === "hole" ? "ph ph-table" : "ph ph-flag"} /> {view === "hole" ? "See the full card" : "Back to the hole"}
        </button>
      </span>
    </div>
  );
  const groups = useMemo(() => holeGroups(teams), [teams]);
  const [groupKey, setGroupKey] = useState(groups[0]?.key ?? "");
  const group = groups.find((g) => g.key === groupKey) ?? groups[0];
  useOpenedOnEntry(({ what, id }) => {
    const key = what === "side" ? `team:${id}` : id;
    if (what === "card" || !groups.some((g) => g.key === key)) return false;
    setGroupKey(key);
    bringToTop(() => document.getElementById(view === "card" ? `card-${key}` : "team-hole"));
    return true;
  });
  /** What the hole view last saved, so "Saved." is only said while true. */
  const [savedDraft, setSavedDraft] = useState("");
  const groupDraft = group
    ? JSON.stringify(group.rows.map(({ team, card }) => cellsIn({ draft, picks }, keyFor(team.teamId, team.matchId, card.playerId))))
    : "";

  /**
   * Every card in the group that has a score on it — and, as on the stroke
   * round, ONE BAD CARD MUST NOT TAKE THE REST WITH IT: each is saved on its
   * own, and any that fail are named rather than lost under a "Saved".
   *
   * AND EVERY OTHER CARD WITH SOMETHING TYPED AND NOT SENT, whichever match is on the screen (20 Dec 2026): the line under the
   * card names it and says to press this button. One with nothing waiting is never sent.
   */
  const saveGroup = () => {
    if (!group) return;
    setOfTheDraw([]);
    const onScreen = group.rows.map(({ team, card }) => keyFor(team.teamId, team.matchId, card.playerId));
    startTransition(async () => {
      const failed: Refusal[] = [];
      const went: string[] = [];
      for (const x of everyCard) {
        const { key } = x;
        // As it is when its turn comes: a score given while the card before it was on its way goes with it, and is the last press.
        const sent = cellsIn(latest.current, key);
        const { read: held, waits } = toSend(key, sent);
        // Nothing on it — no score and no pick-up — is a card left alone.
        // One cleared here still has its clearing to save.
        if (waits.length === 0 && (!onScreen.includes(key) || (sent.every((cell) => cell === null) && held.every((cell) => cell === null)))) continue;
        const whyNot = await saveOne(x, sent);
        if (whyNot) failed.push(whyNot);
        else went.push(key);
      }
      setRefusals(failed);
      setTaken(went);
      if (failed.length) setSavedDraft("");
      // What the club holds now, another phone's holes included.
      else setSavedDraft(JSON.stringify(group.rows.map(({ team, card }) => savesOf(keyFor(team.teamId, team.matchId, card.playerId)).club.read)));
    });
  };

  const save = (teamId: string, playerId: string, matchId: string, saved: (number | null)[]) => {
    const key = keyFor(teamId, matchId, playerId);
    // Falls back to what the server already holds, never to an empty card —
    // an untouched draft must not blank a score somebody already returned.
    const sent = cellsIn({ draft: { ...draft, [key]: draft[key] ?? saved }, picks }, key);
    const card = everyCard.find((x) => x.key === key);
    if (!card) return;
    setOfTheDraw([]);
    startTransition(async () => answeredOne(key, await saveOne(card, sent)));
  };

  /** The answer to two scores on one hole: what is then this screen's alone is sent at once. */
  const asking = conflicts
    .map(({ key, theirs, disputed }) => {
      const shown = cellsIn({ draft, picks }, key);
      return { key, theirs, on: everyCard.find((x) => x.key === key), both: twoAnswers<CardCell>({ shown, base: toSend(key, shown).read, stored: theirs, disputed }) };
    })
    // One whose scores have come to agree meanwhile is passed over, never in the way of the next.
    .find((c) => c.both !== null && c.on !== undefined);
  const choose = (whose: "mine" | "theirs") => {
    if (!asking?.both) return;
    const { key, theirs, both } = asking;
    const cells: readonly CardCell[] = both[whose];
    const card = asking.on!;
    // The club's, said by somebody who has seen both: a press too, where this screen's own save may still land.
    const picked = whose === "theirs" ? theirsChosen<CardCell>(savesOf(key), { holes: askedAbout(both), mine: both.mine, theirs: both.theirs }) : null;
    const numbered = picked !== null && picked.goes.length > 0 && pressesOf(key).again(both.theirs, picked.goes);
    cardSaves.current[key] = cardChosen<CardCell>(numbered && picked ? picked.card : savesOf(key), theirs);
    showCells(key, () => cells, askedAbout(both));
    // Said again, by somebody who has now seen the club's.
    if (whose === "mine") pressesOf(key).again(cells, askedAbout(both));
    noQuestion(key);
    if (casual) {
      refused.current = "";
      setRetry((n) => n + 1);
      return;
    }
    if (toSend(key, cells).waits.length === 0) return;
    setOfTheDraw([]);
    startTransition(async () => answeredOne(key, await saveOne(card, [...cells])));
  };
  const notSavedLine = (
    <NotSavedYet
      words={
        !pending && (!casual || autoFailed)
          ? notSavedWords(
              notSaved.map((n) => ({ name: everyCard.find((x) => x.key === n.id)?.who ?? "A card", holes: n.holes })),
              kept,
              casual ? "" : view === "hole" ? "Press Save scores." : "Press Save card.",
            )
          : ""
      }
      notes={casual ? "" : Object.values(clubSince).filter(Boolean).join(" ")}
    />
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: casual ? 12 : 16 }}>
      {!casual && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {round} —{" "}
          {note}
        </p>
      )}

      {asking?.both && (
        <div key={asking.key} ref={bringIntoView}>
          <CardConflict
            kind="opened"
            whose={asking.on?.who}
            mine={asking.both.mine}
            theirs={asking.both.theirs}
            pars={cardOn(asking.on?.t).pars}
            firstHole={cardOn(asking.on?.t).firstHole}
            busy={pending}
            onKeepMine={() => choose("mine")}
            onTakeTheirs={() => choose("theirs")}
          />
        </div>
      )}

      {teams.length === 0 && (
        <div className="card elev-sm">
          <span className="card-title" style={{ fontSize: 15 }}>No sides drawn yet</span>
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            This round is played by teams, so the sides have to exist before anyone can return a
            card. Draw them on <Link href="/teams">Teams</Link>.
          </p>
        </div>
      )}

      {teams.length > 0 && !casual && (
        <div style={{ display: "flex", gap: 6 }}>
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
              <Icon name={v === "hole" ? "ph ph-flag" : "ph ph-table"} /> {v === "hole" ? "Hole by hole" : "Full card"}
            </button>
          ))}
        </div>
      )}

      {/* Over the cards in both views, once for a match: each of its sides has a row. */}
      {[...new Set(teams.flatMap((t) => t.concededLine ?? []))].map((line) => (
        <p key={line} role="status" style={{ margin: 0, fontSize: 15, lineHeight: 1.5, overflowWrap: "anywhere" }}>
          {line}
        </p>
      ))}

      {view === "hole" && group && (
        // A casual round's hole card is not framed twice.
        <div id="team-hole" className={casual ? undefined : "card elev-sm"} style={{ gap: 12, ...(casual ? { display: "flex", flexDirection: "column" } : {}) }}>
          {groups.length > 1 && (
            <div className="field">
              <label htmlFor="team-hole-group">Scoring</label>
              <select id="team-hole-group" className="input" value={group.key} onChange={(e) => setGroupKey(e.target.value)}>
                {groups.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>
          )}
          {group.rows[0]?.team.own && (
            <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>Played at {group.rows[0].team.own.name}</p>
          )}
          <HoleByHoleCard
            players={group.rows.map(({ team, card }) => ({
              id: keyFor(team.teamId, team.matchId, card.playerId),
              name: card.playerId ? card.playerName : team.teamName,
              // A side's one card is called by the side's name, in full —
              // never shortened as if it were a person.
              ...(card.playerId ? {} : { label: team.teamName }),
              shotsOn: (h: number) => card.shots?.[h] ?? 0,
            }))}
            cards={Object.fromEntries(
              group.rows.map(({ team, card }) => {
                const key = keyFor(team.teamId, team.matchId, card.playerId);
                return [key, draft[key] ?? card.strokes];
              }),
            )}
            pars={cardOn(group.rows[0]?.team).pars}
            yards={[]}
            strokeIndex={cardOn(group.rows[0]?.team).strokeIndex}
            holes={holes}
            firstHole={cardOn(group.rows[0]?.team).firstHole}
            // The holder's own card, by its key, so the mic hears "me". A
            // side's one card belongs to nobody in particular.
            meId={(() => {
              const mine = meId ? group.rows.find(({ card }) => card.playerId === meId) : undefined;
              return mine ? keyFor(mine.team.teamId, mine.team.matchId, mine.card.playerId) : undefined;
            })()}
            voice={casual}
            onSet={(key, hole, value) => setHole(key, hole, value)}
            {...(pickUp
              ? {
                  pickedUp: Object.fromEntries(
                    group.rows.map(({ team, card }) => {
                      const key = keyFor(team.teamId, team.matchId, card.playerId);
                      return [key, picksFor(key)];
                    }),
                  ),
                  onPickUp: (key: string, hole: number, on: boolean) => setPick(key, hole, on),
                  seenPickedUp: (key: string, hole: number) => {
                    const seen = pressesOf(key).seenOn(hole);
                    return seen && seen.value === "P";
                  },
                }
              : {})}
          />
          {[...new Set(group.rows.map(({ team }) => team))].filter((t) => t.noScore).map((t) => (
            <p key={t.teamId} style={{ fontSize: 13, margin: 0 }}>
              <strong>{t.teamName}.</strong> {t.noScore}
            </p>
          ))}
          {casual ? (
            casualFoot
          ) : (
          <>
          {/* Who was not saved and why, directly over the button that was pressed. */}
          {refusedLine(refusalsNow)}
          {drawLine()}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 10, flexWrap: "wrap" }}>
            {savedDraft === groupDraft && savedDraft !== "" && notSaved.length === 0 && refusalsNow.length === 0 && drawSaid === "" && (
              <span role="status" className="text-muted" style={{ fontSize: 13 }}>
                Saved.
              </span>
            )}
            {takenNow.length > 0 && (
              <span role="status" className="text-muted" style={{ fontSize: 13 }}>
                Saved: {takenNow.join(", ")}.
              </span>
            )}
            <button type="button" className="btn btn-primary" disabled={pending} onClick={saveGroup}>
              <Icon name="check" /> {pending ? "Saving…" : "Save scores"}
            </button>
          </div>
          </>
          )}
        </div>
      )}

      {view === "card" && teams.map((t) => (
        <div key={`${t.teamId}:${t.matchId}`} id={`card-${t.matchId || `team:${t.teamId}`}`} className="card elev-sm" style={{ gap: 10 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
            <span className="card-title" style={{ fontSize: 15 }}>{t.teamName}</span>
            {t.opponentName && (
              <span className="text-muted" style={{ fontSize: 13 }}>v {t.opponentName}</span>
            )}
            {/* No tooltip: "Plays off 12" IS the playing handicap, said in
                the words a side would use.

                Only where the SIDE plays one ball (a single "Team card"). In a
                four-ball each player plays off their own strokes, shown on
                their own row, and a side figure beside them — "Plays off 37"
                over a 17 and a 24 — is a number nothing on the card uses. */}
            {/* IN A MATCH the strokes come off the lowest handicap in it, and
                the dots below are `playing - low`: so the tag says what the
                dots show ("Gets 0 · 4 (off the low of 5)"), not the playing
                handicaps they are measured from. */}
            {/* A SHARED ball keeps the side's own figure in a tag of its own — it
                is the side's handicap, whatever the match then takes off it —
                and a match adds the strokes the dots show beside it. */}
            {t.levelMatch && <span className="tag tag-neutral">Gross match: no strokes</span>}
            {!t.levelMatch && t.cards.some((c) => c.playerId === "") && (
              <span className="tag tag-neutral">
                Plays off {t.playingHandicap}
              </span>
            )}
            {t.levelMatch ? null : t.matchLow != null ? (
              (() => {
                const got = playsOffWords(t.cards.map((c) => c.received));
                return got ? <span className="tag tag-neutral">Gets {got} (off the low of {t.matchLow})</span> : null;
              })()
            ) : t.cards.some((c) => c.playerId === "") ? null : (
              /* Where everyone plays their own ball, each partner's own
                 figure in the order the cards are listed (J23). */
              playsOffWords(t.cards.map((c) => c.playing)) && (
                <span className="tag tag-neutral">Plays off {playsOffWords(t.cards.map((c) => c.playing))}</span>
              )
            )}
            <span className="text-muted" style={{ fontSize: 13, marginLeft: "auto" }}>
              {t.played > 0
                ? `${t.grossTotal} gross · ${t.netKnown === false ? "–" : t.netTotal} net · ${t.played} holes`
                : t.matchLine
                  ? `${t.matchLine} · kept hole by hole`
                  : "No score yet"}
            </span>
          </div>

          {t.noScore && <p style={{ fontSize: 13, margin: 0 }}>{t.noScore}</p>}

          {t.own && <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>Played at {t.own.name}</p>}
          {t.cards.map((c) => {
            const { pars, strokeIndex, firstHole } = cardOn(t);
            const key = keyFor(t.teamId, t.matchId, c.playerId);
            const values = draft[key] ?? c.strokes;
            /* The same cell the individual card and the match card use. A
               team's card is still one player's eighteen numbers; that it is
               summed with three others afterwards changes nothing about the
               box they go in. */
            const scoreCell = (i: number) => (
              <ScoreCell
                key={i}
                hole={i}
                firstHole={firstHole}
                value={values[i] ?? null}
                par={pars[i]}
                who={c.playerId ? c.playerName : t.teamName}
                onSet={(v) => setHole(key, i, v)}
                {...(pickUp ? { pickedUp: picksFor(key)[i], onPickUp: (on: boolean) => setPick(key, i, on) } : {})}
              />
            );
            return (
              <div key={key} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 500 }}>
                    {c.playerId ? c.playerName : "Team card"}
                  </span>
                  {c.playerId !== "" && (
                    <span className="text-muted" style={{ fontSize: 13 }}>h/cap {indexLabel(c)}</span>
                  )}
                  {/* A casual card saves itself — see `sendChanged`. */}
                  {!casual && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ marginLeft: "auto" }}
                    disabled={pending}
                    onClick={() => save(t.teamId, c.playerId, t.matchId, c.strokes)}
                  >
                    {pending ? "Saving…" : "Save card"}
                  </button>
                  )}
                </div>
                {!casual && refusedLine(refusalsNow.filter((r) => r.key === key))}
                {!casual && drawLine(key)}
                <div className="sc-wrap">
                  <table className={isEighteen ? "sc sc-eighteen" : "sc"} style={isEighteen ? undefined : { minWidth: 560 }}>
                    <thead>
                      <tr>
                        <th>Hole</th>
                        {front.map((i) => (<th key={i}>{holeNumber(i, firstHole)}</th>))}
                        {isEighteen && <th className="sc-tot">Out</th>}
                        {back.map((i) => (<th key={i}>{holeNumber(i, firstHole)}</th>))}
                        {isEighteen && <th className="sc-tot">In</th>}
                        <th className="sc-tot">Tot</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pars.length > 0 && (
                        <tr className="sc-ref sc-par">
                          <td>Par</td>
                          {front.map((i) => (<td key={i}>{pars[i] ?? "—"}</td>))}
                          {isEighteen && <td className="sc-tot">{totalOf(pars, 0, 9)}</td>}
                          {back.map((i) => (<td key={i}>{pars[i] ?? "—"}</td>))}
                          {isEighteen && <td className="sc-tot">{totalOf(pars, 9, holes)}</td>}
                          <td className="sc-tot">{totalOf(pars, 0, holes)}</td>
                        </tr>
                      )}
                      {strokeIndex.length > 0 && (
                        <tr className="sc-ref">
                          <td>S.I.</td>
                          {front.map((i) => (<td key={i}>{strokeIndex[i] ?? "—"}</td>))}
                          {isEighteen && <td className="sc-tot" />}
                          {back.map((i) => (<td key={i}>{strokeIndex[i] ?? "—"}</td>))}
                          {isEighteen && <td className="sc-tot" />}
                          <td className="sc-tot" />
                        </tr>
                      )}
                      {/* WHERE THE SHOTS FALL. The working behind the net, on
                          the holes it actually happens — and the row this card
                          never had, so a four-ball played off handicap showed
                          a scorer no pops at all. */}
                      {(c.shots ?? []).some((n) => (n ?? 0) > 0) && (
                        <tr className="sc-ref">
                          <td>Shots</td>
                          {front.map((i) => (
                            <td key={i} style={{ color: "var(--color-accent-200)", fontWeight: 700 }}>
                              {c.shots?.[i] ? "•".repeat(c.shots[i]) : ""}
                            </td>
                          ))}
                          {isEighteen && <td className="sc-tot">{totalOf(c.shots ?? [], 0, 9)}</td>}
                          {back.map((i) => (
                            <td key={i} style={{ color: "var(--color-accent-200)", fontWeight: 700 }}>
                              {c.shots?.[i] ? "•".repeat(c.shots[i]) : ""}
                            </td>
                          ))}
                          {isEighteen && <td className="sc-tot">{totalOf(c.shots ?? [], 9, holes)}</td>}
                          <td className="sc-tot">{totalOf(c.shots ?? [], 0, holes)}</td>
                        </tr>
                      )}
                      <tr>
                        <td>Score</td>
                        {/* Front and back emitted separately with the totals
                            between them. Mapping all eighteen in one pass and
                            pushing the totals to the end is the trap the match
                            card's own comments record: every back-nine cell
                            lands under the wrong hole number. */}
                        {front.map((i) => scoreCell(i))}
                        {isEighteen && (
                          <td className="sc-tot">{totalOf(values, 0, 9) || "—"}</td>
                        )}
                        {back.map((i) => scoreCell(i))}
                        {isEighteen && (
                          <td className="sc-tot">{totalOf(values, 9, holes) || "—"}</td>
                        )}
                        <td className="sc-tot">{totalOf(values, 0, holes) || "—"}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      ))}
      {view === "card" && casual && teams.length > 0 && casualFoot}
      <ChangedOnCards cards={everyCard.map(({ key, who, t }) => ({ id: key, who, over: changedSince.of(key), firstHole: cardOn(t).firstHole }))} />
      {notSavedLine}
    </div>
  );
}
