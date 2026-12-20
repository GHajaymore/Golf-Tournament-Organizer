import { adoptStored, sameHole, twoAnswers, type AnyHole, type CardCell } from "@/lib/domain/card-write";
import { cardAnswered, cardSent, cardToSend, clubAgreed, clubHolds, clubNow, heardLate, memoryFound, memoryKept, notOkAnswer, readWhenReopened, readWherePutBack, TakenLate, thrownAnswer, type ClubCard, type KeptMemory } from "@/lib/domain/club-card";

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
) => Promise<{ ok: boolean; error?: string; /** Not ok, and the club may hold the card all the same (`notTaken`). */ mayHold?: boolean; card?: (number | null)[] | (C | null)[]; /** The same with where a ball was picked up; a side's card is read from here. */ cells?: (C | null)[]; theirs?: (C | null)[] }>;

export type MatchCardSent<C extends AnyHole = CardCell> =
  | {
      ok: true;
      base: (C | null)[];
      serverHolds: (C | null)[] | null;
      /** The stored card differs from the sent one only on holes this phone did not change: the save LANDED. */
      theirsWins: boolean;
      /** The stored card taken into `current`, the screen now. `base`: the card that screen had read, before this answer. */
      adopt: (current: readonly (C | null)[], base: readonly (C | null)[]) => (C | null)[];
    }
  | { ok: false; error: string; /** It failed once the card was in: the club may hold it. */ mayHold?: boolean; /** The card as it stands, where it changed since it was read (`matchCardQuestion`). */ theirs?: (C | null)[];
      /** `base` with each hole put back over this phone's own unheard score read as the club has it, so it is not asked about (`readWherePutBack`). */
      putBack?: (shown: readonly (C | null)[], base: readonly (C | null)[]) => (C | null)[];
    };

/**
 * A QUEUED CARD TRAVELS WITH THE READ IT WAS BUILT ON (7 Dec 2026, QA ruling).
 *
 * The strokes are what the screen held when the person pressed; the read is the base the screen held at that same
 * moment. They are sent as a pair, never the strokes with a newer read, because a hole the person did not touch
 * reads as "unchanged" only against the read they started from.
 *
 * `unheard`: the values sent before it and not answered for (`ClubCard`), so a page opened again still knows them. Left out
 * where there is none.
 */
export type QueuedMatchCard<C extends AnyHole = CardCell> = { strokes: (C | null)[]; read: (C | null)[]; unheard?: KeptMemory<C> };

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
 */
export function matchCardSender<C extends AnyHole = CardCell>(drawn: readonly (C | null)[], holes: number) {
  let club: ClubCard<C> = clubHolds<C>(fitCard<C | null>(drawn, holes));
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
    /** Answered after a newer save was. Refused, there is nothing to do with it. */
    const late = (was: { is: "taken" | "refused" | "lost" }): Promise<never> => {
      const doubt = heardLate<C>(club, changed, was);
      if (!doubt) return oldNews();
      club = doubt;
      throw new TakenLate();
    };
    let res: MatchCardSent<C>;
    try {
      res = await sendAgainstBase({ save: input.save, matchId: input.matchId, sent, base: read, holes });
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
      return res;
    }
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
  };
  /**
   * `over`: tapped over a Final result, so every hole on the copy was tapped, the same as the result or not.
   * The memory is put on the copy here, so it is in the type whatever card was handed in.
   */
  const copyOf = <Q extends QueuedMatchCard<C> & { over?: boolean }>(copy: Q): Q & { unheard?: KeptMemory<C> } => {
    const { strokes, read, over } = copy;
    const inCopy = (hole: number, v: C | null) => sameHole(v, strokes[hole]) && !sameHole(strokes[hole], over ? null : read[hole]);
    const unheard: KeptMemory<C> = memoryKept<C>(club.unheard)
      .map(([hole, values]): KeptMemory<C>[number] => [hole, values.filter((v) => !inCopy(hole, v))])
      .filter(([, values]) => values.length > 0);
    return unheard.length > 0 ? { ...copy, unheard } : copy;
  };
  const remembers = (copy: QueuedMatchCard<C>): (C | null)[] => {
    // The copy itself may have been sent, and the answer not come: what it changed is in doubt with the rest.
    const found: ClubCard<C> = { read: club.read, unheard: memoryFound<C>(copy.unheard) };
    const read = fitCard<C | null>(copy.read, holes);
    club = cardSent<C>(found, { sent: fitCard<C | null>(copy.strokes, holes), read, n: 0 });
    return readWhenReopened<C>(found.unheard, read, found.read);
  };
  return Object.assign(send, { reading, holds, replaced, copyOf, remembers });
}

/**
 * One save of `sent` against `base`: what the next base is, and how the screen takes in the stored card.
 *
 * A hole is the person's own since the send where the screen differs from what it had read, with the holes this save changed at
 * what it sent (20 Dec 2026). It was "differs from what was sent": a hole turned to the other phone's by the last answer and
 * put back while this save was out was exactly what was sent, so it read as untouched and turned to theirs again.
 */
export async function sendAgainstBase<C extends AnyHole = CardCell>(input: {
  save: MatchCardSave<C>;
  matchId: string;
  sent: (C | null)[];
  base: (C | null)[];
  holes: number;
}): Promise<MatchCardSent<C>> {
  const { save, matchId, sent, base, holes } = input;
  const res = await save(matchId, sent, base);
  if (!res.ok) return { ok: false, error: res.error ?? "Couldn't save that card.", ...(res.mayHold ? { mayHold: true } : {}), ...(res.theirs ? { theirs: fitCard<C | null>(res.theirs, holes) } : {}) };
  const answered = (res.cells ?? res.card) as (C | null)[] | undefined;
  if (!answered) return { ok: true, base, serverHolds: null, theirsWins: false, adopt: (current) => fitCard<C | null>(current, holes) };
  const stored = fitCard<C | null>(answered, holes);
  return {
    ok: true,
    base: stored,
    serverHolds: stored,
    theirsWins: differsOnlyWhereUntouched(sent, base, stored),
    adopt: (current, screenBase) => {
      const known = Array.from({ length: holes }, (_, i) => (sameHole(sent[i], base[i]) ? (screenBase[i] ?? null) : (sent[i] ?? null)));
      return adoptStored<C | null>(fitCard<C | null>(current, holes), known, stored);
    },
  };
}
