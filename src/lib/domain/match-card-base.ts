import { adoptStored, sameHole, twoAnswers, type AnyHole, type CardCell, type PairNames } from "@/lib/domain/card-write";
import { cleanSeen, copyIsForThisDraw, madeInOf, type Sides } from "@/lib/domain/drawn-as-seen";
import { namesRead, type KeptAs } from "@/lib/domain/pending-card";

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
) => Promise<
  { ok: boolean; error?: string; card?: (number | null)[] | (C | null)[]; /** The same with where a ball was picked up; a side's card is read from here. */ cells?: (C | null)[]; theirs?: (C | null)[] } & RefusalMarks
>;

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
};

/** Every mark there is. Carried by name, and read only where each means something (`sendFate`). */
const MARKS = ["forGood", "stopped", "at", "open"] as const satisfies readonly (keyof RefusalMarks)[];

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
      adopt: (current: readonly (C | null)[]) => (C | null)[];
    }
  | ({ ok: false; error: string; /** The card as it stands, where it changed since it was read (`matchCardQuestion`). */ theirs?: (C | null)[] } & RefusalMarks);

/**
 * A QUEUED CARD TRAVELS WITH THE READ IT WAS BUILT ON (7 Dec 2026, QA ruling).
 *
 * The strokes are what the screen held when the person pressed; the read is the base the screen held at that same
 * moment. They are sent as a pair, never the strokes with a newer read, because a hole the person did not touch
 * reads as "unchanged" only against the read they started from.
 *
 * AND WITH THE PAIR IT WAS MADE FOR (n13, 23 Dec 2026). Draw again gives a match other players and keeps its id, so a card
 * kept on the phone is found again under the new pair. The save is handed the pair written HERE, never the page's, and
 * where the card was made with it.
 */
export type QueuedMatchCard<C extends AnyHole = CardCell> = {
  strokes: (C | null)[];
  read: (C | null)[];
  /** The pair, by id in slot order. None: the page drew a side still to be decided, or the copy is from before this. */
  seen?: Sides;
  /** The same two by name, for the sentence about a copy the page no longer draws. */
  names?: readonly [string, string];
  /** Where it was made (`madeInOf`). None: the desk's, or a copy from before this. */
  madeIn?: string;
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
export function laidOver<C extends AnyHole>(copy: { strokes?: readonly (C | null)[]; read?: readonly (C | null)[] }, drawn: readonly (C | null)[], holes: number): { cells: (C | null)[]; base: (C | null)[] } | null {
  const cells = fitCard<C | null>(copy.strokes, holes);
  const base = fitCard<C | null>(copy.read, holes);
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
export function matchCardQuestion(input: { shown: MatchCardCells; base: CardCell[]; theirs: CardCell[] }): {
  mine: CardCell[];
  theirs: CardCell[];
  keep: QueuedMatchCard<CardCell>;
  take: QueuedMatchCard<CardCell>;
} | null {
  const { shown, base, theirs } = input;
  const answers = twoAnswers<CardCell>({ shown, base, stored: theirs });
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

/** After a save landed: the holes it changed against its read, and the row now holds as sent, are this phone's own. */
export function ownWritesAfter<C extends AnyHole>(input: {
  own: OwnWrites<C>;
  sent: readonly (C | null)[];
  read: readonly (C | null)[];
  stored: readonly (C | null)[];
}): OwnWrites<C> {
  const { own, sent, read, stored } = input;
  return stored.map((v, i) => {
    const s = sent[i] ?? null;
    return s !== (read[i] ?? null) && (v ?? null) === s ? s : own[i];
  });
}

/**
 * THE KEEPER'S SENDER: one per card on screen, holding what the server last answered and which of its holes are
 * this phone's own writes, so each queued card is sent with its read lifted past this phone's own landed saves
 * (`readAfterOwnSaves`). Pure apart from that memory, so the whole send can be driven in a unit test.
 */
export function matchCardSender<C extends AnyHole = CardCell>(drawn: readonly (C | null)[], holes: number) {
  let heard: (C | null)[] = fitCard<C | null>(drawn, holes);
  let own: OwnWrites<C> = new Array<C | null | undefined>(holes).fill(undefined);
  return async function send(input: { save: MatchCardSave<C>; matchId: string; value: QueuedMatchCard<C> }): Promise<MatchCardSent<C>> {
    const sent = fitCard<C | null>(input.value.strokes, holes);
    const read = readAfterOwnSaves<C>({ read: fitCard<C | null>(input.value.read, holes), heard, own });
    const res = await sendAgainstBase({ save: input.save, matchId: input.matchId, sent, base: read, seen: input.value.seen, madeIn: input.value.madeIn, holes });
    if (res.ok && res.serverHolds) {
      own = ownWritesAfter<C>({ own, sent, read, stored: res.serverHolds });
      heard = res.serverHolds;
    }
    // Changed by somebody else since: what this phone wrote there is no longer what the card holds, so no read is lifted to it.
    if (!res.ok && res.theirs) heard = fitCard<C | null>(res.theirs, holes);
    return res;
  };
}

/** One save of `sent` against `base`: what the next base is, and how the screen takes in the stored card. */
export async function sendAgainstBase<C extends AnyHole = CardCell>(input: {
  save: MatchCardSave<C>;
  matchId: string;
  sent: (C | null)[];
  base: (C | null)[];
  /** The pair the card says it is for; a card that does not say is sent with none. */
  seen?: Sides;
  /** Where the card says it was made, the same way. */
  madeIn?: string;
  holes: number;
}): Promise<MatchCardSent<C>> {
  const { save, matchId, sent, base, seen, madeIn, holes } = input;
  const res = await (madeIn ? save(matchId, sent, base, seen, madeIn) : seen ? save(matchId, sent, base, seen) : save(matchId, sent, base));
  if (!res.ok) return { ...refusalOf(res, "Couldn't save that card."), ...(res.theirs ? { theirs: fitCard<C | null>(res.theirs, holes) } : {}) };
  const answered = (res.cells ?? res.card) as (C | null)[] | undefined;
  if (!answered) return { ok: true, base, serverHolds: null, theirsWins: false, adopt: (current) => fitCard<C | null>(current, holes) };
  const stored = fitCard<C | null>(answered, holes);
  return {
    ok: true,
    base: stored,
    serverHolds: stored,
    theirsWins: differsOnlyWhereUntouched(sent, base, stored),
    adopt: (current) => adoptStored<C | null>(fitCard<C | null>(current, holes), sent, stored),
  };
}
