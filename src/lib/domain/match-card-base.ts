import { adoptStored } from "@/lib/domain/card-write";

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
  sent: readonly (number | null)[],
  read: readonly (number | null)[],
  stored: readonly (number | null)[],
): boolean {
  const n = Math.max(sent.length, read.length, stored.length);
  for (let i = 0; i < n; i += 1) {
    const s = sent[i] ?? null;
    if ((stored[i] ?? null) !== s && s !== (read[i] ?? null)) return false;
  }
  return true;
}

/** The card as the server held it, fitted to the round. */
export function fitCard(card: readonly (number | null)[] | undefined, holes: number): MatchCardCells {
  return Array.from({ length: holes }, (_, i) => card?.[i] ?? null);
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
