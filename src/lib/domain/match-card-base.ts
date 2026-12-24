import { adoptStored, sameHole, twoAnswers, type AnyHole, type CardCell, type PairNames, type SaidOver } from "@/lib/domain/card-write";
import { cardAnswered, cardSent, cardToSend, clubAgreed, clubHolds, clubNow, heardLate, memoryFound, memoryKept, notOkAnswer, readWhenReopened, readWherePutBack, TakenLate, thrownAnswer, type ClubCard, type KeptMemory } from "@/lib/domain/club-card";
import { cleanSeen, copyIsForThisDraw, madeInOf, type Sides } from "@/lib/domain/drawn-as-seen";
import { pressesOnACard } from "@/lib/domain/page-presses";
import { namesRead, type KeptAs } from "@/lib/domain/pending-card";
import type { OrderAnswer, SaveFrom } from "@/lib/domain/save-order";
import type { HoleResult } from "@/lib/domain/types";

/**
 * THE SCREEN AND THE `read` ARE ONE THING (F1 part 2, 7 Dec 2026).
 *
 * A round-code match card names the card it READ when it saves (`savePlayMatchCard`'s `opts.read`), and the
 * server writes only the holes the phone changed against that read. That is only right if the SCREEN holds what
 * the read says it does. Until this module the read came from somewhere newer than the screen: the screen never
 * took the server's card, so a stale phone's SECOND save sent its blank holes against a read that held another
 * phone's values, and wrote blanks over them.
 *
 * So the keeper holds a `base` — the card as the server last said it held it (the card drawn at first) — sends
 * it as `read` and, after each accepted save, moves it on to the card the save returned and takes that card into
 * the screen (`adoptStored`): a hole the person has not touched since the send shows the server's value; one they
 * typed since keeps what they typed. A refused save moves nothing.
 */

/** A card of one player's ball in singles never holds a "P": it has no way to say one. A side's card does (C3, 12 Dec 2026). */
export type MatchCardCells = CardCell[];

/**
 * `C`: what one hole of this card holds. A score or a pick-up; or who won it, on a match kept by tapping (12 Dec 2026, C2:
 * that card sent every hole it had, and wiped what the other side's phone had tapped since).
 */
export type MatchCardSave<C extends AnyHole = CardCell> = (
  matchId: string,
  strokes: (C | null)[],
  read: (C | null)[],
  /** The pair the card was made for, in slot order: the COPY's own, so none for one that does not say. */
  seen?: Sides,
  /** Where it was made (`madeInOf`): the COPY's own too, and after the pair always. */
  madeIn?: string,
  /** Which press on each hole is the last (`domain/page-presses.ts`): the COPY's own too, and after where it was made always. */
  from?: SaveFrom,
) => Promise<
  { ok: boolean; error?: string; card?: (number | null)[] | (C | null)[]; /** The same with where a ball was picked up; a side's card is read from here. */ cells?: (C | null)[]; theirs?: (C | null)[] } & OrderAnswer & RefusalMarks
>;

/**
 * THE CLUB'S TWO DOORS FOR A MATCH CARD, as a page hands them to whatever sends a copy its own card does not hold (`KeptCards`):
 * the holes of a tapped card, or one ball's scores. Each is told what the card had read, its pair, where it was made and the order
 * of its presses, the COPY's own. `ball`: whose scores, at the round code, where one phone may keep another player's.
 *
 * `ball` IS THE LAST OF ALL, after the order: the player app hands its action here as it is, whose sixth argument is the order too
 * and is read whatever it holds. A name in that place would be an order nobody can read, and no type would say so
 * (`a-press-says-its-order.test.ts` holds the two to one place).
 */
export type MatchDoors = {
  holes: (matchId: string, cells: HoleResult[], read: HoleResult[], seen?: Sides, madeIn?: string, from?: SaveFrom) => Promise<{ ok: boolean; error?: string; holes?: HoleResult[] } & OrderAnswer & RefusalMarks>;
  scores: (matchId: string, cells: CardCell[], read: CardCell[], seen?: Sides, madeIn?: string, from?: SaveFrom, ball?: string) => ReturnType<MatchCardSave<CardCell>>;
};

/** What a refusal can carry beside its words (n13): each is the door's to say, and none is worked out from the sentence. */
export type RefusalMarks = {
  /** It was for a pair no longer in the match, and the club has every figure on its record: the phone may forget it. */
  forGood?: true;
  /** No other try can change it, and the club holds nothing of it: the phone keeps the card and stops sending it. */
  stopped?: "kept";
  /** The club's instant, beside that mark. */
  at?: string;
  /** The match as it is now, by name, for somebody who has it to go to ("Open zz-Cat v zz-Ann"). */
  open?: string;
  /** It failed once the card was in, or nobody can say (`notTaken`): the club may hold it, so the phone goes on remembering it (`notOkAnswer`). */
  mayHold?: boolean;
  /**
   * Refused only FOR NOW: the same card is taken once something else has happened. `code`: the round code on this phone has
   * ended, and entering it again is what helps. `later`: play has not begun, something is not decided yet, or another save landed
   * first (said by the writer of the card; two different scores on one hole are never this).
   */
  wait?: "code" | "later";
};

/** Every mark there is. Carried by name, and read only where each means something (`sendFate`, and `notOkAnswer` for `mayHold`). */
const MARKS = ["forGood", "stopped", "at", "open", "mayHold", "wait"] as const satisfies readonly (keyof RefusalMarks)[];

/** The marks an answer came with, and nothing else of it. */
export function marksOf(res: RefusalMarks): RefusalMarks {
  return Object.fromEntries(MARKS.flatMap((mark) => (res[mark] ? [[mark, res[mark]]] : []))) as RefusalMarks;
}

/** THE ONE REBUILD of a refusal on its way from a door to the queue: every mark it came with goes on, or the queue never hears it. */
export function refusalOf(res: { error?: string } & RefusalMarks, plain: string): { ok: false; error: string } & RefusalMarks {
  return { ok: false, error: res.error ?? plain, ...marksOf(res) };
}

export type MatchCardSent<C extends AnyHole = CardCell> =
  | {
      ok: true;
      base: (C | null)[];
      serverHolds: (C | null)[] | null;
      /** The stored card differs from the sent one only on holes this phone did not change: the save LANDED. */
      theirsWins: boolean;
      /** The stored card taken into `current`, the screen now. `base`: the card that screen had read, before this answer. */
      adopt: (current: readonly (C | null)[], base: readonly (C | null)[]) => (C | null)[];
      /** The card's write number now. */
      writeNo?: number;
      /** The holes, by index, whose press in this save is an older one than what the card holds. */
      notIn?: number[];
      /** Of those, the ones to tell the person of: nothing was pressed there since, and the card holds something else. */
      changed?: SaidOver[];
    }
  | ({
      ok: false;
      error: string;
      writeNo?: number;
      /** The holes, by index, the club says are in dispute (`twoAnswers`). */
      disputed?: number[];
      /** The card as it stands, where it changed since it was read (`matchCardQuestion`). */
      theirs?: (C | null)[];
      /** `base` with each hole put back over this phone's own unheard score read as the club has it, so it is not asked about (`readWherePutBack`). */
      putBack?: (shown: readonly (C | null)[], base: readonly (C | null)[]) => (C | null)[];
    } & RefusalMarks);

/**
 * A QUEUED CARD TRAVELS WITH THE READ IT WAS BUILT ON (7 Dec 2026, QA ruling).
 *
 * The strokes are what the screen held when the person pressed; the read is the base the screen held at that same
 * moment. They are sent as a pair, never the strokes with a newer read, because a hole the person did not touch
 * reads as "unchanged" only against the read they started from.
 *
 * `unheard`: the values sent before it and not answered for (`ClubCard`), so a page opened again still knows them. Left out
 * where there is none.
 *
 * AND WITH THE PAIR IT WAS MADE FOR (n13, 23 Dec 2026). Draw again gives a match other players and keeps its id, so a card
 * kept on the phone is found again under the new pair. The save is handed the pair written HERE, never the page's, and
 * where the card was made with it.
 */
export type QueuedMatchCard<C extends AnyHole = CardCell> = {
  strokes: (C | null)[];
  read: (C | null)[];
  unheard?: KeptMemory<C>;
  /** The pair, by id in slot order. None: the page drew a side still to be decided, or the copy is from before this. */
  seen?: Sides;
  /** The same two by name, for the sentence about a copy the page no longer draws. */
  names?: readonly [string, string];
  /** Where it was made (`madeInOf`). None: the desk's, or a copy from before this. */
  madeIn?: string;
  /**
   * WHICH PRESS ON EACH HOLE IS THE LAST, AND WHAT THE PAGE HAD SEEN (24 Dec 2026, `domain/page-presses.ts`): put on the copy as it
   * is made (`copyOf`) and sent with it exactly so, however often and from whatever page. None: a copy from before this, which is
   * sent, and judged, as it always was.
   */
  from?: SaveFrom;
  /**
   * WHOSE IT IS (23 Dec 2026), written so that a copy can be told apart, and said in words, once its match is gone from the
   * page: who pressed and by which door; what the match was called; 10 where the card starts there; and on a stroke card the
   * name of the ball's player. For the phone alone: no save is handed any of them. None at the desk. Read back by `saidOnTheCopy`.
   */
  by?: KeptAs["by"];
  matchWord?: string;
  firstHole?: 10;
  holder?: string;
};

/** The match a page draws: its two sides, by id (as `sidesOf` reads them) and by name. */
export type DrawnSides = { ids: Sides; names: readonly [string, string] };

/**
 * WHOSE PHONE A CARD IS KEPT ON, AND BY WHICH DOOR: the session's player, never the ball's holder. `matchWord` is what the
 * match is called ("final"). Null at the desk (Score entry), which keeps nothing for a player.
 */
export type KeptAt = { door: "me" | "code"; playerId: string; eventId: string; stageId: string; matchWord: string };

/** The pair a page's own save says it is for: none while a side is still to be decided, which no door can read. */
export function pairDrawn(sides: DrawnSides): Sides | undefined {
  return sides.ids[0] && sides.ids[1] ? sides.ids : undefined;
}

/** What a page's own save says of where it was made: the event, and at the round code the round too. None at the desk. */
export function madeInAt(kept: Pick<KeptAt, "door" | "eventId" | "stageId"> | null): string | undefined {
  if (!kept) return undefined;
  return kept.door === "code" ? madeInOf({ eventId: kept.eventId, stageId: kept.stageId }) : madeInOf({ eventId: kept.eventId });
}

/** A card ready for the queue, saying whose it is and where it was made. Every tap of a keeper goes through here, so none can leave without. */
export function queuedFor<C extends AnyHole>(card: { strokes: (C | null)[]; read: (C | null)[] }, sides: DrawnSides, kept: KeptAs | null): QueuedMatchCard<C> {
  const seen = pairDrawn(sides);
  const madeIn = madeInAt(kept && kept.by);
  return { strokes: card.strokes, read: card.read, ...(seen ? { seen, names: sides.names } : {}), ...(madeIn ? { madeIn } : {}), ...saidOnTheCopy(kept) };
}

const isWord = (v: unknown): v is string => typeof v === "string" && v !== "";

/**
 * WHOSE A COPY SAYS IT IS: the one reader, which the writer above goes through too, so nothing is written that would not be read.
 * What it does not say, or says in a way that cannot be read, is absent: a copy from before this says none of it.
 */
export function saidOnTheCopy(copy: unknown): Pick<QueuedMatchCard, "by" | "matchWord" | "firstHole" | "holder"> {
  if (!copy || typeof copy !== "object") return {};
  const { by, matchWord, firstHole, holder } = copy as { by?: unknown; matchWord?: unknown; firstHole?: unknown; holder?: unknown };
  const whose = keeperRead(by);
  return {
    ...(whose ? { by: whose } : {}),
    ...(isWord(matchWord) ? { matchWord } : {}),
    ...(firstHole === 10 ? { firstHole: 10 as const } : {}),
    ...(isWord(holder) ? { holder } : {}),
  };
}

/** Who pressed, by which door, in which event and round: all four, or it is not read at all. */
function keeperRead(raw: unknown): KeptAs["by"] | null {
  if (!raw || typeof raw !== "object") return null;
  const { door, playerId, eventId, stageId } = raw as Partial<KeptAs["by"]>;
  if (door !== "me" && door !== "code") return null;
  return isWord(playerId) && isWord(eventId) && isWord(stageId) ? { door, playerId, eventId, stageId } : null;
}

/** Whether a card in the queue, or found on the phone, was made for the pair the page draws now. */
export function queuedForThisDraw(copy: { seen?: unknown }, page: { sides: DrawnSides; drawnAgain: boolean }): boolean {
  const seen = cleanSeen(copy.seen);
  return copyIsForThisDraw({ copySeen: seen === "bad" ? null : seen, page: page.sides.ids, drawnAgain: page.drawnAgain });
}

/** A copy's own pair by name, or null where it does not say. */
export function namesOnTheCopy(copy: { names?: unknown }): PairNames | null {
  const names = namesRead(copy.names);
  return names && { a: names[0], b: names[1] };
}

/** What a keeper's queue writes on every copy (`queuedFor`), and beside one the club will never take (`keptCopy`). None at the desk, which keeps no player's card. */
export function keptAs(kept: KeptAt | null, card: { matchId: string; kind: "holes" | "scores"; holder: string | null; firstHole: number }): KeptAs | null {
  if (!kept) return null;
  const { door, playerId, eventId, stageId, matchWord } = kept;
  return { by: { door, playerId, eventId, stageId }, matchWord, ...card };
}

/**
 * A copy found on the phone, put together with the card as the club drew it: what the screen holds then, and what that was
 * read from. Null: every hole entered here is there already. Where both sides gave a hole something different it is left as
 * the copy had it, with its own read, so the person is asked and nothing is written over.
 */
export function laidOver<C extends AnyHole>(copy: { strokes?: readonly (C | null)[]; read?: readonly (C | null)[]; /** Tapped over a Final result, on a blank card: blank is what it is set against. */ over?: boolean }, drawn: readonly (C | null)[], holes: number): { cells: (C | null)[]; base: (C | null)[] } | null {
  const cells = fitCard<C | null>(copy.strokes, holes);
  const base = fitCard<C | null>(copy.over ? [] : copy.read, holes);
  if (differsOnlyWhereUntouched(cells, base, drawn)) return null;
  if (twoAnswers<C | null>({ shown: cells, base, stored: drawn })) return { cells, base };
  return { cells: adoptStored<C | null>(cells, base, drawn), base: [...drawn] };
}

/**
 * TWO SCORES FOR ONE HOLE OF A MATCH CARD (12 Dec 2026): what each answer puts on the screen, and what it has then read.
 *
 * A refused card used to say so and stop: the read never moved on, so every later save was refused too, and a reload sent
 * the same card to the same refusal. Now the person is asked, as on the player's own card (`CardConflict`). Null: nothing
 * both changed is left to ask about.
 *
 * A pick-up is an answer like a score: the desk's pick-up over a score typed here is asked about in those words, and one on
 * a hole this phone did not touch is drawn and kept.
 */
export function matchCardQuestion(input: { shown: MatchCardCells; base: CardCell[]; theirs: CardCell[]; /** The holes the club says are in dispute. */ disputed?: readonly number[] }): {
  mine: CardCell[];
  theirs: CardCell[];
  keep: QueuedMatchCard<CardCell>;
  take: QueuedMatchCard<CardCell>;
} | null {
  const { shown, base, theirs, disputed } = input;
  const answers = twoAnswers<CardCell>({ shown, base, stored: theirs, disputed });
  if (!answers) return null;
  return { ...answers, keep: matchCardOver(answers.mine, theirs), take: matchCardOver(answers.theirs, theirs) };
}

/** These holes as this screen draws them, having read `theirs`: what goes to the queue next. */
export function matchCardOver(cells: readonly CardCell[], theirs: readonly CardCell[]): QueuedMatchCard<CardCell> {
  return { strokes: [...cells], read: cells.map((_, i) => theirs[i] ?? null) };
}

/**
 * A SAVE THAT LANDED WITH ANOTHER PHONE'S HOLES. Every hole where the stored card differs from what was sent is
 * one this phone did not change against its read: those are the other phone's, the server kept them, and the save
 * is done. A difference on a hole this phone DID change is a real refusal.
 */
export function differsOnlyWhereUntouched(
  sent: readonly AnyHole[],
  read: readonly AnyHole[],
  stored: readonly AnyHole[],
): boolean {
  const n = Math.max(sent.length, read.length, stored.length);
  for (let i = 0; i < n; i += 1) {
    if (!sameHole(stored[i], sent[i]) && !sameHole(sent[i], read[i])) return false;
  }
  return true;
}

/** The card as the server held it, fitted to the round. */
export function fitCard<C extends AnyHole = CardCell>(card: readonly C[] | undefined, holes: number): (C | null)[] {
  return Array.from({ length: holes }, (_, i) => card?.[i] ?? null);
}

/**
 * Per hole, the value this phone's own LANDED saves last wrote there; `undefined` where it has written nothing.
 * A cleared hole is a write too, so it holds `null`.
 */
export type OwnWrites<C extends AnyHole = CardCell> = (C | null | undefined)[];

/**
 * A PHONE'S OWN CORRECTION, PRESSED WHILE ITS LAST SAVE WAS STILL OUT, IS NOT A CONFLICT WITH ITSELF (8 Dec 2026).
 *
 * A queued card travels with the read it was built on (above). But a card pressed while this phone's previous save
 * was on its way was built on a base from BEFORE that save, so every hole the previous save wrote reads, in it, as
 * it was before: blank. When the person corrects such a hole (Par, then straight back to Bogey on a slow line) the
 * server compares "you read blank" with the 4 this same phone has just stored, and refuses the 5 as "hole 2 is now
 * 4, you have 5". Every retry carried the same old read, so the correction never landed (CI run 47998684979,
 * `match-card-stale-phone.spec.ts:168`: the 5 was refused three times in 16 s).
 *
 * So at SEND time the read is lifted, hole by hole, to the card the server last answered — only where the value it
 * holds is one this phone's own landed save wrote, and the queued read is older there. Another phone's hole is
 * never lifted (its value is not in `own`), so a hole the person did not touch still reads as "unchanged" only
 * against the read they started from, and a hole another phone changed after this one's save is still refused.
 */
export function readAfterOwnSaves<C extends AnyHole>(input: {
  /** The read the queued card was built on. */
  read: readonly (C | null)[];
  /** The card the server last answered with (as drawn, before any save). */
  heard: readonly (C | null)[];
  own: OwnWrites<C>;
}): (C | null)[] {
  const { read, heard, own } = input;
  return read.map((r, i) => {
    const mine = own[i];
    const held = heard[i] ?? null;
    return mine !== undefined && held === mine && (r ?? null) !== held ? held : (r ?? null);
  });
}

/**
 * After a save landed: the holes it changed against its read, and the row now holds as sent, are this phone's own.
 *
 * One the row holds as something else is its own no more: somebody changed it, and this screen shows theirs from here on. It
 * stayed this phone's own, so when the other phone put it back the read was lifted to it, the value on the screen looked
 * tapped, and it was written over theirs with nobody asked (19 Dec 2026).
 */
export function ownWritesAfter<C extends AnyHole>(input: {
  own: OwnWrites<C>;
  sent: readonly (C | null)[];
  read: readonly (C | null)[];
  stored: readonly (C | null)[];
}): OwnWrites<C> {
  const { own, sent, read, stored } = input;
  return stored.map((v, i) => {
    const s = sent[i] ?? null;
    return s !== (read[i] ?? null) && (v ?? null) === s ? s : own[i] === (v ?? null) ? own[i] : undefined;
  });
}

/**
 * THE KEEPER'S SENDER: one per card on screen, holding what the server last answered and which of its holes are
 * this phone's own writes, so each queued card is sent with its read lifted past this phone's own landed saves
 * (`readAfterOwnSaves`). Pure apart from that memory, so the whole send can be driven in a unit test.
 *
 * It also remembers the cards sent and not answered (`ClubCard`), and `reading` says what a card on the screen has read once
 * they are counted: a hole put back while a save was out, or after its answer was lost, still goes. The keeper hands that to
 * the phone's own copy too, so it is still known after the page is opened again. `overResult`: holes tapped over a Final
 * result name the result and nothing else, because the club refuses any other read of one (`writeTappedHoles`). Not even this
 * phone's own hole over it is named: a result going back may have landed with its answer lost, and every later tap was refused.
 *
 * `holds`: the person has the club's own card in front of them, chosen or agreed with. No hole of it is this phone's own from
 * then on: somebody else giving a hole the same answer later is theirs, and is asked about. What was sent and never answered
 * stays in doubt (20 Dec 2026), because an older save still on its way lands whatever was chosen here; all but a hole somebody
 * else has scored since `base`, the card this screen had read, and since the club last said what it held (`clubAgreed`).
 *
 * `replaced`: the club took a Final result over every hole sent from here. It answers for all of them, as a taken save does.
 *
 * SENDS ARE NUMBERED. A save given up on may be answered after a newer one was, and what it says of the club is then out of
 * date: it moves nothing. It used to turn the screen back to the card before. One the club took, or may hold, may have reached it
 * last, though, so what it changed is in doubt again and the queue is told (`heardLate`): a hole put back over it goes once more.
 *
 * `copyOf` puts the memory into the phone's own copy of a card, less what the copy says by itself, and `remembers` takes both up
 * and answers with what the copy is to count as read against the card just drawn (`readWhenReopened`).
 *
 * AND THE ORDER OF THE PRESSES (24 Dec 2026, `domain/page-presses.ts`), where the page was told the card's write number: `copyOf` is
 * the one place a copy is given it. A save with an order is judged by it at the club, so one answered late needs nothing sent again
 * over it. `tookUp`: a copy found on the phone is on this card, with its own order or none. `forgets`: that copy is done with, and
 * the club has all of it. Every way through a keeper that lays a copy down calls one of the two.
 */
export function matchCardSender<C extends AnyHole = CardCell>(drawn: readonly (C | null)[], holes: number, asDrawn: { writeNo: number | undefined; firstHole: number } = { writeNo: undefined, firstHole: 1 }) {
  let club: ClubCard<C> = clubHolds<C>(fitCard<C | null>(drawn, holes));
  const presses = pressesOnACard<C>({ holes, writeNo: asDrawn.writeNo, same: (a, b) => sameHole(a, b) });
  /** The card as the club last SAID it, before any refusal still being asked about. `club.read` moves at the refusal, and a kept copy's read can be the score in doubt. */
  let said: readonly (C | null)[] = club.read;
  const noneOwn = (): OwnWrites<C> => new Array<C | null | undefined>(holes).fill(undefined);
  let own: OwnWrites<C> = noneOwn();
  const sends = { out: 0, answered: 0 };
  const oldNews = () => new Promise<never>(() => {});
  const reading = (cells: readonly (C | null)[], read: readonly (C | null)[]): (C | null)[] =>
    cardToSend<C>(cells, clubNow<C>(club, readAfterOwnSaves<C>({ read, heard: club.read, own }))).read;
  const send = async (input: { save: MatchCardSave<C>; matchId: string; value: QueuedMatchCard<C>; overResult?: boolean }): Promise<MatchCardSent<C>> => {
    const sent = fitCard<C | null>(input.value.strokes, holes);
    const asRead = fitCard<C | null>(input.value.read, holes);
    const read = input.overResult ? asRead : reading(sent, asRead);
    sends.out += 1;
    const n = sends.out;
    // Over a Final result the card was blank, so what was tapped is what this save changes, the same as the result or not.
    const changed = { sent, read: input.overResult ? fitCard<C | null>([], holes) : read, n };
    club = cardSent<C>(club, changed);
    const { from } = input.value;
    /** Answered after a newer save was. Refused, there is nothing to do with it; nor where it said its order, for it went over nothing newer. */
    const late = (was: { is: "taken" | "refused" | "lost" }): Promise<never> => {
      if (from) return oldNews();
      const doubt = heardLate<C>(club, changed, was);
      if (!doubt) return oldNews();
      club = doubt;
      throw new TakenLate();
    };
    let res: MatchCardSent<C>;
    try {
      res = await sendAgainstBase({ save: input.save, matchId: input.matchId, sent, base: read, seen: input.value.seen, madeIn: input.value.madeIn, from, holes, firstHole: asDrawn.firstHole });
    } catch (e) {
      const was = thrownAnswer(e);
      if (n < sends.answered) return late(was);
      if (was.is === "refused") sends.answered = n;
      club = cardAnswered<C>(club, n, was);
      throw e;
    }
    if (n < sends.answered) return late(res.ok ? { is: "taken" } : notOkAnswer(res));
    if (res.ok) {
      sends.answered = n;
      if (res.serverHolds) own = ownWritesAfter<C>({ own, sent, read, stored: res.serverHolds });
      club = cardAnswered<C>(club, n, { is: "taken", stored: res.serverHolds ?? club.read });
      if (res.serverHolds) said = club.read;
      presses.answered(from, { taken: true, writeNo: res.writeNo });
      const { notIn = [], serverHolds } = res;
      const over = notIn.flatMap((i): SaidOver[] => {
        const [mine, now] = [sent[i] ?? null, serverHolds?.[i] ?? null];
        return serverHolds && presses.isLast(from, i) && !sameHole(mine, now) ? [{ index: i, mine, now }] : [];
      });
      return over.length > 0 ? { ...res, changed: over } : res;
    }
    presses.answered(from, { taken: false, writeNo: res.writeNo, disputed: res.disputed });
    const was = notOkAnswer(res);
    if (was.is === "refused") sends.answered = n;
    const asItWas = club;
    club = cardAnswered<C>(club, n, was);
    if (!res.theirs) return res;
    // Changed by somebody else since: what this phone wrote there is no longer what the card holds, so no read is lifted to it.
    const stored = fitCard<C | null>(res.theirs, holes);
    club = clubNow<C>(club, stored);
    return { ...res, putBack: (shown, base) => readWherePutBack<C>(asItWas, { sent, shown, base: fitCard<C | null>(base, holes), stored }) };
  };
  const holds = (card: readonly (C | null)[], base: readonly (C | null)[]): void => {
    club = clubAgreed<C>(club, fitCard<C | null>(card, holes), fitCard<C | null>(base, holes), said);
    said = club.read;
    own = noneOwn();
  };
  const replaced = (by: readonly (C | null)[]): void => {
    // The result went after them all, so it takes the next number: any save still out is then old news.
    sends.out += 1;
    sends.answered = sends.out;
    club = cardAnswered<C>(club, sends.out, { is: "taken", stored: fitCard<C | null>(by, holes) });
    said = club.read;
    own = noneOwn();
    presses.replaced();
  };
  /**
   * The order these holes go with. None where one of them differs from what was read and from what the club last said, and nobody
   * pressed it here: with an order it would be left out and nobody told, and without one it is judged as it always was.
   */
  const orderOf = (strokes: readonly (C | null)[], read: readonly (C | null)[]): SaveFrom | undefined => {
    const order = presses.orderOf(strokes);
    if (!order) return undefined;
    const { n: numbers } = order;
    const nobodys = (cell: C | null, i: number) => sameHole(cell ?? undefined, read[i] ?? undefined) || sameHole(cell ?? undefined, club.read[i] ?? undefined);
    return numbers.every((no, i) => no !== null || nobodys(strokes[i] ?? null, i)) ? order : undefined;
  };
  /**
   * `over`: tapped over a Final result, so every hole on the copy was tapped, the same as the result or not.
   * The memory is put on the copy here, so it is in the type whatever card was handed in.
   */
  const copyOf = <Q extends QueuedMatchCard<C> & { over?: boolean }>(copy: Q): Q & { unheard?: KeptMemory<C>; from?: SaveFrom } => {
    const { strokes, read, over } = copy;
    const from = orderOf(fitCard<C | null>(strokes, holes), fitCard<C | null>(over ? [] : read, holes));
    const inOrder = from ? { ...copy, from } : copy;
    const inCopy = (hole: number, v: C | null) => sameHole(v, strokes[hole]) && !sameHole(strokes[hole], over ? null : read[hole]);
    const unheard: KeptMemory<C> = memoryKept<C>(club.unheard)
      .map(([hole, values]): KeptMemory<C>[number] => [hole, values.filter((v) => !inCopy(hole, v))])
      .filter(([, values]) => values.length > 0);
    return unheard.length > 0 ? { ...inOrder, unheard } : inOrder;
  };
  const tookUp = (copy: { strokes: readonly (C | null)[]; from?: unknown }): void => presses.takeUp(copy.from, fitCard<C | null>(copy.strokes, holes));
  const remembers = (copy: QueuedMatchCard<C>): (C | null)[] => {
    // The copy itself may have been sent, and the answer not come: what it changed is in doubt with the rest.
    const found: ClubCard<C> = { read: club.read, unheard: memoryFound<C>(copy.unheard) };
    const read = fitCard<C | null>(copy.read, holes);
    tookUp(copy);
    club = cardSent<C>(found, { sent: fitCard<C | null>(copy.strokes, holes), read, n: 0 });
    return readWhenReopened<C>(found.unheard, read, found.read);
  };
  const { pressed, again, whole, answered } = presses;
  return Object.assign(send, { reading, holds, replaced, copyOf, remembers, tookUp, pressed, again, whole, answered, forgets: presses.replaced });
}

/**
 * A COPY MADE FOR ANOTHER PAIR, sent as it was made: its own card, its own read, its own pair (n13), and what it says of the
 * scores sent before it and never answered for. NEVER through the keeper's sender: that one remembers what THIS pair's card sent
 * and heard, and another pair's scores in it would be read as this one's from then on. Over a Final result it names the result.
 */
export function sendAsMade<C extends AnyHole = CardCell>(input: { save: MatchCardSave<C>; matchId: string; copy: QueuedMatchCard<C> & { over?: boolean }; holes: number }): Promise<MatchCardSent<C>> {
  const { save, matchId, copy, holes } = input;
  const { from, firstHole = 1 } = copy;
  const sent = fitCard<C | null>(copy.strokes, holes);
  const read = fitCard<C | null>(copy.read, holes);
  const base = copy.over ? read : cardToSend<C>(sent, { read, unheard: memoryFound<C>(copy.unheard) }).read;
  return sendAgainstBase<C>({ save, matchId, sent, base, seen: copy.seen, madeIn: copy.madeIn, from, holes, firstHole });
}

/**
 * One save of `sent` against `base`: what the next base is, and how the screen takes in the stored card.
 *
 * A hole is the person's own since the send where the screen differs from what it had read, with the holes this save changed at
 * what it sent (20 Dec 2026). It was "differs from what was sent": a hole turned to the other phone's by the last answer and
 * put back while this save was out was exactly what was sent, so it read as untouched and turned to theirs again.
 *
 * A hole the club says is not in (`notIn`) counts as one this phone did not change: the save is done, and what stands there is the club's.
 */
export async function sendAgainstBase<C extends AnyHole = CardCell>(input: {
  save: MatchCardSave<C>;
  matchId: string;
  sent: (C | null)[];
  base: (C | null)[];
  /** The pair the card says it is for; a card that does not say is sent with none. */
  seen?: Sides;
  /** Where the card says it was made, the same way. */
  madeIn?: string;
  /** The order of its presses, the same way. */
  from?: SaveFrom;
  holes: number;
  /** The number of the card's first hole: the club names holes by the card. */
  firstHole?: number;
}): Promise<MatchCardSent<C>> {
  const { save, matchId, sent, base, seen, madeIn, from, holes, firstHole = 1 } = input;
  const res = await (from ? save(matchId, sent, base, seen, madeIn, from) : madeIn ? save(matchId, sent, base, seen, madeIn) : seen ? save(matchId, sent, base, seen) : save(matchId, sent, base));
  const number = res.writeNo !== undefined ? { writeNo: res.writeNo } : {};
  const byIndex = (named: readonly number[] | undefined): number[] => (named ?? []).map((hole) => hole - firstHole).filter((i) => i >= 0 && i < holes);
  if (!res.ok) {
    const disputed = byIndex(res.disputed);
    return { ...refusalOf(res, "Couldn't save that card."), ...number, ...(disputed.length > 0 ? { disputed } : {}), ...(res.theirs ? { theirs: fitCard<C | null>(res.theirs, holes) } : {}) };
  }
  const answered = (res.cells ?? res.card) as (C | null)[] | undefined;
  if (!answered) return { ok: true, base, serverHolds: null, theirsWins: false, adopt: (current) => fitCard<C | null>(current, holes), ...number };
  const stored = fitCard<C | null>(answered, holes);
  const notIn = byIndex(res.notIn);
  return {
    ok: true,
    base: stored,
    serverHolds: stored,
    ...number,
    ...(notIn.length > 0 ? { notIn } : {}),
    theirsWins: differsOnlyWhereUntouched(sent, base.map((v, i) => (notIn.includes(i) ? (sent[i] ?? null) : v)), stored),
    adopt: (current, screenBase) => {
      const known = Array.from({ length: holes }, (_, i) => (sameHole(sent[i], base[i]) ? (screenBase[i] ?? null) : (sent[i] ?? null)));
      return adoptStored<C | null>(fitCard<C | null>(current, holes), known, stored);
    },
  };
}
