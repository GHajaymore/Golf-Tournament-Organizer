import { adoptStored } from "@/lib/domain/card-write";
import { sameAnswer, type KeptHole } from "@/lib/domain/phone-card";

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

export type MatchCardCells = (number | null)[];

export type MatchCardSave = (
  matchId: string,
  strokes: MatchCardCells,
  read: MatchCardCells,
) => Promise<{ ok: boolean; error?: string; card?: MatchCardCells }>;

export type MatchCardSent =
  | {
      ok: true;
      base: MatchCardCells;
      serverHolds: MatchCardCells | null;
      /** The stored card differs from the sent one only on holes this phone did not change: the save LANDED. */
      theirsWins: boolean;
      adopt: (current: readonly (number | null)[]) => MatchCardCells;
    }
  | { ok: false; error: string };

/**
 * A QUEUED CARD TRAVELS WITH THE READ IT WAS BUILT ON (7 Dec 2026, QA ruling).
 *
 * The strokes are what the screen held when the person pressed; the read is the base the screen held at that same
 * moment. They are sent as a pair, never the strokes with a newer read, because a hole the person did not touch
 * reads as "unchanged" only against the read they started from.
 */
export type QueuedMatchCard = { strokes: MatchCardCells; read: MatchCardCells };

/**
 * A SAVE THAT LANDED WITH ANOTHER PHONE'S HOLES. Every hole where the stored card differs from what was sent is
 * one this phone did not change against its read: those are the other phone's, the server kept them, and the save
 * is done. A difference on a hole this phone DID change is a real refusal.
 */
export function differsOnlyWhereUntouched(
  sent: readonly KeptHole[],
  read: readonly KeptHole[],
  stored: readonly KeptHole[],
): boolean {
  const n = Math.max(sent.length, read.length, stored.length);
  for (let i = 0; i < n; i += 1) {
    if (!sameAnswer(stored[i], sent[i]) && !sameAnswer(sent[i], read[i])) return false;
  }
  return true;
}

/** The card as the server held it, fitted to the round. */
export function fitCard(card: readonly (number | null)[] | undefined, holes: number): MatchCardCells {
  return Array.from({ length: holes }, (_, i) => card?.[i] ?? null);
}

/**
 * Per hole, the value this phone's own LANDED saves last wrote there; `undefined` where it has written nothing.
 * A cleared hole is a write too, so it holds `null`.
 */
export type OwnWrites = (number | null | undefined)[];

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
export function readAfterOwnSaves(input: {
  /** The read the queued card was built on. */
  read: readonly (number | null)[];
  /** The card the server last answered with (as drawn, before any save). */
  heard: readonly (number | null)[];
  own: OwnWrites;
}): MatchCardCells {
  const { read, heard, own } = input;
  return read.map((r, i) => {
    const mine = own[i];
    const held = heard[i] ?? null;
    return mine !== undefined && held === mine && (r ?? null) !== held ? held : (r ?? null);
  });
}

/** After a save landed: the holes it changed against its read, and the row now holds as sent, are this phone's own. */
export function ownWritesAfter(input: {
  own: OwnWrites;
  sent: readonly (number | null)[];
  read: readonly (number | null)[];
  stored: readonly (number | null)[];
}): OwnWrites {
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
export function matchCardSender(drawn: readonly (number | null)[], holes: number) {
  let heard = fitCard(drawn, holes);
  let own: OwnWrites = new Array<number | null | undefined>(holes).fill(undefined);
  return async function send(input: { save: MatchCardSave; matchId: string; value: QueuedMatchCard }): Promise<MatchCardSent> {
    const sent = fitCard(input.value.strokes, holes);
    const read = readAfterOwnSaves({ read: fitCard(input.value.read, holes), heard, own });
    const res = await sendAgainstBase({ save: input.save, matchId: input.matchId, sent, base: read, holes });
    if (res.ok && res.serverHolds) {
      own = ownWritesAfter({ own, sent, read, stored: res.serverHolds });
      heard = res.serverHolds;
    }
    return res;
  };
}

/** One save of `sent` against `base`: what the next base is, and how the screen takes in the stored card. */
export async function sendAgainstBase(input: {
  save: MatchCardSave;
  matchId: string;
  sent: MatchCardCells;
  base: MatchCardCells;
  holes: number;
}): Promise<MatchCardSent> {
  const { save, matchId, sent, base, holes } = input;
  const res = await save(matchId, sent, base);
  if (!res.ok) return { ok: false, error: res.error ?? "Couldn't save that card." };
  if (!res.card) return { ok: true, base, serverHolds: null, theirsWins: false, adopt: (current) => fitCard(current, holes) };
  const stored = fitCard(res.card, holes);
  return {
    ok: true,
    base: stored,
    serverHolds: stored,
    theirsWins: differsOnlyWhereUntouched(sent, base, stored),
    adopt: (current) => adoptStored(fitCard(current, holes), sent, stored),
  };
}
