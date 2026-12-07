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
  | { ok: true; base: MatchCardCells; serverHolds: MatchCardCells | null; adopt: (current: readonly (number | null)[]) => MatchCardCells }
  | { ok: false; error: string };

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
  if (!res.card) return { ok: true, base, serverHolds: null, adopt: (current) => fitCard(current, holes) };
  const stored = fitCard(res.card, holes);
  return { ok: true, base: stored, serverHolds: stored, adopt: (current) => adoptStored(fitCard(current, holes), sent, stored) };
}
