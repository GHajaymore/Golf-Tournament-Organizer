import { cellsHeld, FOR, holesListed, paired, type AnyHole, type KeptOnThePhone } from "@/lib/domain/card-write";
import { cleanMadeIn, madeHere } from "@/lib/domain/drawn-as-seen";
import { holeNumber } from "@/lib/domain/hole-number";
import { saidOnTheCopy, type QueuedMatchCard } from "@/lib/domain/match-card-base";
import { keysOf, PENDING, stillOffered, type KeptReader, type KeptStore, type OfferedMatches } from "@/lib/domain/pending-card";

/* ── A COPY STILL TO BE SENT, FOR A MATCH THE PAGE DOES NOT DRAW (24 Dec 2026) ──────────────────────────────────────────
 *
 * Only a card on the screen sends its copy, and a final drawn again takes the card away: Bea's hole for Ann v Bea sat on her
 * phone, nothing sent it and nothing said so. This finds those copies. It reads the send queue and changes nothing in it.
 *
 * WHOSE IT IS. At My match a person has signed in, so a copy is its maker's and nobody else's; one made at the round code is
 * shown to its maker and sent by the round code's page, which holds that session. At the round code a name is chosen from a
 * list and never proved, so a copy made in this round is THE PHONE'S, tapped or strokes, once the round's list no longer
 * offers that match with that pair: nobody can open its card again. While it does, or where the page was handed no list, it
 * is its maker's only. A copy that does not say whose it is, or where it was made, is nobody's: left alone, on the phone.
 *
 * IN A FILE OF ITS OWN, read by the list on the two match pages (`KeptCards`) and by nothing else: a player's own card uses the same
 * queue (`pending-card.ts`), must work with no signal, and downloads everything it uses at the start.
 */

/** What a page knows of the matches it draws. */
export type MatchesOnThePage = {
  /** The matches that are this person's, one whose card is not on this screen too: that card has the copy, and sends it. */
  mine: readonly string[];
  /** The round code's list. Null: a lineup not announced yet, so it may not be handed over; and at My match, which has none. */
  offered: OfferedMatches | null;
};

export type StrandedMatchCopy = {
  key: string;
  stageId: string;
  /** The rest of its key, which is what `pendingKey` calls the player. */
  id: string;
  matchId: string;
  kind: "holes" | "scores";
  /** Whose ball a stroke card is. Null for a tapped one, which is nobody's. */
  ball: string | null;
  /** False: this page shows it, and the round code's page is the one that sends it. */
  sends: boolean;
  copy: QueuedMatchCard<AnyHole> & { over?: boolean };
};

export function strandedCopiesFor(reader: KeptReader, page: MatchesOnThePage, store: KeptStore): StrandedMatchCopy[] {
  return keysOf(PENDING, store)
    .sort()
    .flatMap((key) => {
      const card = matchCardAt(key);
      if (!card || page.mine.includes(card.matchId)) return [];
      const copy = copyRead(store.getItem(key));
      const sends = copy && sentFromHere(reader, card.matchId, copy, page.offered);
      return copy && sends !== null ? [{ key, ...card, sends, copy }] : [];
    });
}

/** Which match card a key of the send queue is for: `match-a:<match>` tapped, `<ball>:<match>` strokes. Null for any other card. */
function matchCardAt(key: string): Pick<StrandedMatchCopy, "stageId" | "id" | "matchId" | "kind" | "ball"> | null {
  const parts = key.slice(PENDING.length).split(":");
  const [stageId, whose, matchId] = parts;
  // "match:": a tapped card from when it turned round for a holder on side B (`MatchKeeper`). Nothing picks one up.
  if (parts.length !== 3 || !stageId || !whose || !matchId || whose === "match") return null;
  const tapped = whose === "match-a";
  return { stageId, id: `${whose}:${matchId}`, matchId, kind: tapped ? "holes" : "scores", ball: tapped ? null : whose };
}

/** A copy as it was made, or null for anything else found there. */
function copyRead(raw: string | null): StrandedMatchCopy["copy"] | null {
  try {
    const found: unknown = JSON.parse(raw ?? "null");
    const { strokes, read } = (found ?? {}) as { strokes?: unknown; read?: unknown };
    return Array.isArray(strokes) && Array.isArray(read) ? (found as StrandedMatchCopy["copy"]) : null;
  } catch {
    return null;
  }
}

/** Whether this page sends it (true), only shows it (false), or has nothing to say of it (null). */
function sentFromHere(reader: KeptReader, matchId: string, copy: StrandedMatchCopy["copy"], offered: OfferedMatches | null): boolean | null {
  const { by } = saidOnTheCopy(copy);
  const madeIn = cleanMadeIn(copy.madeIn);
  if (!by || madeIn === null) return null;
  // Tapped over a Final result and every hole taken off again: there is nothing on it, and sent it would blank that result.
  if (copy.over === true && copy.strokes.every((v) => (v ?? null) === null)) return null;
  const { eventId, playerId } = reader;
  const makers = by.playerId === playerId && by.eventId === eventId;
  if (reader.door === "me") {
    if (!makers) return null;
    if (madeHere(madeIn, { eventId })) return true;
    return madeHere(madeIn, { eventId, stageId: by.stageId }) ? false : null;
  }
  if (!madeHere(madeIn, { eventId, stageId: reader.stageId })) return null;
  const phones = offered !== null && !stillOffered(offered, matchId, copy.seen);
  return makers || phones ? true : null;
}

/**
 * WHERE A COPY STILL TO BE SENT STANDS, for a match its page does not draw: said under whose match it is.
 *   sending   on its way, or waiting for a signal
 *   shown     made at the round code and read at My match, which does not send it
 *   later     the club cannot take it yet, and `why` is the door's own sentence
 *   code      the round code on this phone has ended
 */
export type NotSentYet = { is: "sending" | "shown" | "code" } | { is: "later"; why: string };

/** `holder` is said where the ball is not the reader's own: null, or none, says whose match and no more. */
export function notSentYetWords(kept: Pick<KeptOnThePhone, "kind" | "names" | "holder">, now: NotSentYet): string {
  const what = kept.kind === "scores" ? "scores" : "holes";
  if (now.is === "later") {
    const why = now.why.trim();
    return `The club cannot take these ${what} yet: ${why && !/[.!?]$/.test(why) ? `${why}.` : why} They are kept on this phone and sent again each time this page is opened.`;
  }
  if (now.is === "code") return `The round code on this phone has ended, so these ${what} cannot be sent. Enter the round code again and they are sent.`;
  const match = kept.names ? paired({ a: kept.names[0], b: kept.names[1] }) : "a match that is no longer on this page";
  return [
    `This phone holds ${what} entered${now.is === "shown" ? " at the round code" : ""} for ${kept.holder ? `${kept.holder} in ` : ""}${match}.`,
    "The club does not have them yet.",
    now.is === "shown" ? "Open the round code on this phone to send them." : "They are being sent to the club.",
  ].join(" ");
}

/** The club TOOK that copy after all: which holes, and whose match. `whose` card of strokes it was: at the round code nobody is "you". */
export function savedAfterAllWords(kept: KeptOnThePhone, whose: "your" | "this phone's"): string {
  const { cells, read } = cellsHeld(kept);
  const differs = cells.flatMap((c, i) => ((c ?? null) !== (read[i] ?? null) ? [i] : []));
  const holes = (differs.length > 0 ? differs : cells.flatMap((c, i) => ((c ?? null) !== null ? [i] : []))).map((i) => holeNumber(i, kept.firstHole ?? 1));
  const listed = `${holes.length === 1 ? "hole" : "holes"} ${holesListed(holes)}`;
  const what = holes.length === 0 ? "this card" : kept.kind === "scores" ? `${whose} ${holes.length === 1 ? "score" : "scores"} for ${listed}` : listed;
  return `The club saved ${what}${kept.names ? `${FOR}${paired({ a: kept.names[0], b: kept.names[1] })}` : ""}.`;
}
