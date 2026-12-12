import { adoptStored, sameHole, twoAnswers, type AnyHole, type CardCell } from "@/lib/domain/card-write";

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
 * `S`: what this card sends for a hole, a score, or who won it on a match kept by tapping (12 Dec 2026, C2: that card sent
 * every hole it had, and wiped what the other side's phone had tapped since). `R`: what the club may hold there.
 */
export type MatchCardSave<S extends AnyHole = number | null, R extends AnyHole = CardCell> = (
  matchId: string,
  strokes: (S | null)[],
  read: (R | null)[],
) => Promise<{ ok: boolean; error?: string; card?: (number | null)[] | (S | null)[]; /** The same with where a ball was picked up; a side's card is read from here. */ cells?: (S | null)[]; theirs?: (R | null)[] }>;

export type MatchCardSent<S extends AnyHole = number | null, R extends AnyHole = CardCell> =
  | {
      ok: true;
      base: (R | null)[];
      serverHolds: (S | null)[] | null;
      /** The stored card differs from the sent one only on holes this phone did not change: the save LANDED. */
      theirsWins: boolean;
      adopt: (current: readonly (S | null)[]) => (S | null)[];
    }
  | { ok: false; error: string; /** The card as it stands, where it changed since it was read (`matchCardQuestion`). */ theirs?: (R | null)[] };

/**
 * A QUEUED CARD TRAVELS WITH THE READ IT WAS BUILT ON (7 Dec 2026, QA ruling).
 *
 * The strokes are what the screen held when the person pressed; the read is the base the screen held at that same
 * moment. They are sent as a pair, never the strokes with a newer read, because a hole the person did not touch
 * reads as "unchanged" only against the read they started from.
 */
export type QueuedMatchCard<S extends AnyHole = number | null, R extends AnyHole = CardCell> = { strokes: (S | null)[]; read: (R | null)[] };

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
export function fitCard<C extends AnyHole = number | null>(card: readonly C[] | undefined, holes: number): (C | null)[] {
  return Array.from({ length: holes }, (_, i) => card?.[i] ?? null);
}

/**
 * Per hole, the value this phone's own LANDED saves last wrote there; `undefined` where it has written nothing.
 * A cleared hole is a write too, so it holds `null`.
 */
export type OwnWrites<S extends AnyHole = number | null> = (S | null | undefined)[];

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
export function readAfterOwnSaves<S extends R, R extends AnyHole = CardCell>(input: {
  /** The read the queued card was built on. */
  read: readonly (R | null)[];
  /** The card the server last answered with (as drawn, before any save). */
  heard: readonly (R | null)[];
  own: OwnWrites<S>;
}): (R | null)[] {
  const { read, heard, own } = input;
  return read.map((r, i) => {
    const mine = own[i];
    const held = heard[i] ?? null;
    return mine !== undefined && held === mine && (r ?? null) !== held ? held : (r ?? null);
  });
}

/** After a save landed: the holes it changed against its read, and the row now holds as sent, are this phone's own. */
export function ownWritesAfter<S extends R, R extends AnyHole = CardCell>(input: {
  own: OwnWrites<S>;
  sent: readonly (S | null)[];
  read: readonly (R | null)[];
  stored: readonly (S | null)[];
}): OwnWrites<S> {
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
export function matchCardSender<S extends R = number | null, R extends AnyHole = CardCell>(drawn: readonly (S | null)[], holes: number) {
  let heard: (R | null)[] = fitCard<S | null>(drawn, holes);
  let own: OwnWrites<S> = new Array<S | null | undefined>(holes).fill(undefined);
  return async function send(input: { save: MatchCardSave<S, R>; matchId: string; value: QueuedMatchCard<S, R> }): Promise<MatchCardSent<S, R>> {
    const sent = fitCard<S | null>(input.value.strokes, holes);
    const read = readAfterOwnSaves<S, R>({ read: fitCard<R | null>(input.value.read, holes), heard, own });
    const res = await sendAgainstBase({ save: input.save, matchId: input.matchId, sent, base: read, holes });
    if (res.ok && res.serverHolds) {
      own = ownWritesAfter<S, R>({ own, sent, read, stored: res.serverHolds });
      heard = res.serverHolds;
    }
    // Changed by somebody else since: what this phone wrote there is no longer what the card holds, so no read is lifted to it.
    if (!res.ok && res.theirs) heard = fitCard<R | null>(res.theirs, holes);
    return res;
  };
}

/** One save of `sent` against `base`: what the next base is, and how the screen takes in the stored card. */
export async function sendAgainstBase<S extends R = number | null, R extends AnyHole = CardCell>(input: {
  save: MatchCardSave<S, R>;
  matchId: string;
  sent: (S | null)[];
  base: (R | null)[];
  holes: number;
}): Promise<MatchCardSent<S, R>> {
  const { save, matchId, sent, base, holes } = input;
  const res = await save(matchId, sent, base);
  if (!res.ok) return { ok: false, error: res.error ?? "Couldn't save that card.", ...(res.theirs ? { theirs: fitCard<R | null>(res.theirs, holes) } : {}) };
  const answered = (res.cells ?? res.card) as (S | null)[] | undefined;
  if (!answered) return { ok: true, base, serverHolds: null, theirsWins: false, adopt: (current) => fitCard<S | null>(current, holes) };
  const stored = fitCard<S | null>(answered, holes);
  return {
    ok: true,
    base: stored,
    serverHolds: stored,
    theirsWins: differsOnlyWhereUntouched(sent, base, stored),
    adopt: (current) => adoptStored<S | null>(fitCard<S | null>(current, holes), sent, stored),
  };
}
