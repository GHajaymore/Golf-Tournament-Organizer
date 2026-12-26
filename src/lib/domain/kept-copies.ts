import { FOR, holeSaid, holesListed, holesOfACopy, ON_ITS_CARD, paired, resultSaid, strokesSaid, type AnyHole, type CardCell, type HoleWon, type KeptOnThePhone, type PairNames } from "@/lib/domain/card-write";
import { cleanMadeIn, cleanSeen, madeHere, type Sides } from "@/lib/domain/drawn-as-seen";
import { holeNumber } from "@/lib/domain/hole-number";
import { saidOnTheCopy, type QueuedMatchCard } from "@/lib/domain/match-card-base";
import {
  clubHeldKey,
  entriesAt,
  keptFor,
  madeByKey,
  newestFirst,
  NOT_TAKEN,
  pairKept,
  PENDING,
  pressOrderKey,
  readKept,
  sameCard,
  type KeptAs,
  type KeptCopy,
  type KeptReader,
  type KeptStore,
} from "@/lib/domain/pending-card";
import { answerOf, sameAnswer, type KeptHole } from "@/lib/domain/phone-card";
import { lastPresses, orderOnACopy, type SaveFrom } from "@/lib/domain/save-order";

/* ── WHAT ONLY THE LIST ABOVE A PAGE READS (`KeptCards`): the copies this phone kept, a match's and a round's, and their words ── */

/**
 * AT THE ROUND CODE THE ONLY COPY OF A CARD IS THE PHONE'S TOO, once the round's list no longer offers that match with that pair
 * (Golf, 24 Dec 2026, 5.2): the same condition as a copy still to be sent. Nobody opens that name again, so kept for its maker
 * alone it was on the phone and on no screen. The club's answer (`told`) is not: it was said to one person, and may say "you".
 * Nor is a card that says no pair: the list cannot be asked about it, so it stays its maker's.
 */
const isThePhones = (reader: KeptReader, kept: KeptCopy, offered: OfferedMatches | null): boolean => {
  const { told, by, matchId, copy } = kept;
  return reader.door === "code" && !told && by.door === "code" && by.eventId === reader.eventId && by.stageId === reader.stageId && pairKept(kept) !== "" &&
    offered !== null && !stillOffered(offered, matchId, (copy as { seen?: unknown } | null | undefined)?.seen);
};

/** THE ONE READER, newest first: what this phone kept for this person, whatever became of the match. Changes nothing. `offered`: the round's list, where the page has one. */
export function keptCopiesFor(reader: KeptReader, store: KeptStore, offered: OfferedMatches | null = null): KeptCopy[] {
  return keptKeys(store)
    .flatMap((key) => entriesAt(store.getItem(key)))
    .flatMap((entry) => {
      const kept = readKept(entry);
      return kept && (keptFor(reader, kept) || isThePhones(reader, kept, offered)) ? [kept] : [];
    })
    .sort(newestFirst);
}

/** THE ONE REMOVER: this record and no other. The key goes with its last entry. */
export function removeKept(record: KeptCopy, store: KeptStore): void {
  for (const key of keptKeys(store)) {
    const entries = entriesAt(store.getItem(key));
    const left = entries.filter((entry) => {
      const kept = readKept(entry);
      return !kept || !(sameCard(kept, record) && kept.at === record.at && kept.by.eventId === record.by.eventId && kept.by.stageId === record.by.stageId && kept.holder === record.holder);
    });
    if (left.length === entries.length) continue;
    if (left.length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(left));
  }
}

/** Every key of the kind, listed before anything is taken away: removing one moves the rest along. */
function keysOf(kind: string, store: KeptStore): string[] {
  return Array.from({ length: store.length }, (_, i) => store.key(i)).filter((key): key is string => key !== null && key.startsWith(kind));
}
function keptKeys(store: KeptStore): string[] {
  return keysOf(NOT_TAKEN, store);
}

/** Every match of the round with its pair as it is drawn now, as the round code's page was handed it. */
export type OfferedMatches = { matches: readonly { id: string; seen: Sides }[] };

/** Whether the list holds this match with the pair the copy was made for: a match with a side to be decided has none, nor has its copy. */
function stillOffered(offered: OfferedMatches, matchId: string, seen: unknown): boolean {
  const pair = cleanSeen(seen);
  if (pair === "bad") return false;
  return offered.matches.some((m) => m.id === matchId && (pair ? m.seen[0] === pair[0] && m.seen[1] === pair[1] : !m.seen[0] || !m.seen[1]));
}

/** That card in words, never as cells (cells invite a tap): whose match, and every hole, score or result it holds. */
export function keptCardWords(kept: KeptOnThePhone): { match: string; held: string } {
  if (kept.kind === "card") return { match: [kept.holder ?? "A player", kept.round].filter(Boolean).join(", "), held: heldInWords(kept, null) };
  const pair: PairNames | null = kept.names ? { a: kept.names[0], b: kept.names[1] } : null;
  const match = pair ? `${paired(pair)}${kept.matchWord ? `, ${kept.matchWord}` : ""}` : "A match on this phone";
  return { match, held: heldInWords(kept, pair) };
}

/**
 * A COPY FOR A ROUND THE CLUB CLEARED, on a page that draws no card for that player (Golf Product Lead, 25 Dec 2026). The door's own
 * sentence (`clearedByTheClubWords`) is for the player at their card: "your card", "enter them again". Here the reader is mostly the one
 * who kept score for somebody else, and has nothing to enter them on, so it says whose card it was and who can. `holes`: by number, as
 * the club named them. The copy is kept to be read, never sent again, and the club gets no line: it cleared the round on purpose.
 */
export function clearedOffThePageWords(kept: Pick<KeptAs, "by" | "matchId" | "holder">, holes: readonly number[]): string {
  const card = kept.by.playerId === kept.matchId ? "your card" : `${kept.holder ? `${kept.holder}'s` : "that player's"} card`;
  const one = holes.length === 1;
  const scores = one ? `The score on this phone for hole ${holesListed(holes)} is` : `The scores on this phone for holes ${holesListed(holes)} are`;
  const them = one ? "If it belongs to the round being played now, the organizer can enter it." : "If they belong to the round being played now, the organizer can enter them.";
  return `The club cleared ${card} for this round. ${scores} not on it. ${them}`;
}

/** Who won, read off the device: a side, a half, or nothing it can say. */
const wonOf = (v: unknown): HoleWon | null => (v === "A" || v === "B" || v === "H" ? v : null);

/** The holes a copy holds and what they were read from. Tapped over a Final result the card was blank: what it read is the result, and no hole of it was cleared here. */
function cellsHeld({ copy }: Pick<KeptOnThePhone, "copy">): { cells: unknown[]; read: unknown[] } {
  // A copy from before a card travelled with its read is the bare list of its holes.
  if (Array.isArray(copy)) return { cells: copy as unknown[], read: [] };
  const { strokes, read, over } = (copy && typeof copy === "object" ? copy : {}) as { strokes?: unknown; read?: unknown; over?: unknown };
  return { cells: Array.isArray(strokes) ? (strokes as unknown[]) : [], read: Array.isArray(read) && over !== true ? (read as unknown[]) : [] };
}

function heldInWords(kept: KeptOnThePhone, pair: PairNames | null): string {
  const of = (kept.copy && typeof kept.copy === "object" ? kept.copy : {}) as Record<string, unknown>;
  const sentence = (said: string): string => (said ? `${said.charAt(0).toUpperCase()}${said.slice(1)}.` : "");
  if (kept.kind === "result") {
    const winner = wonOf(of.winner);
    return winner ? sentence(`result: ${resultSaid(winner, typeof of.margin === "string" ? of.margin : "", pair ?? ON_ITS_CARD)}`) : "";
  }
  const { cells, read } = cellsHeld(kept);
  // Every hole it holds, not only the ones it changed: this is said where the club has no such match to hold the rest.
  const holes = Array.from({ length: Math.max(cells.length, read.length) }, (_, i) => i).filter((i) => (cells[i] ?? null) !== null || (read[i] ?? null) !== null);
  const at = (i: number): number => holeNumber(i, kept.firstHole ?? 1);
  if (kept.kind === "card") {
    const pressed = lastPresses((of as { from?: unknown }).from, cells.length);
    const sent = holesOfACopy({ cells: cells.map((v) => answerOf(v as KeptHole)), read: read.map((v) => answerOf(v as KeptHole)), pressed });
    return sent.length ? `Scores, ${sent.map(({ index, cell }) => strokesSaid({ hole: at(index), strokes: cell })).join(", ")}.` : "";
  }
  if (kept.kind === "holes") {
    return sentence(holes.map((i) => holeSaid({ hole: at(i), won: wonOf(cells[i]) }, pair ?? ON_ITS_CARD)).join(", "));
  }
  const strokes = (v: unknown): CardCell => (typeof v === "number" || v === "P" ? v : null);
  const said = holes.map((i) => strokesSaid({ hole: at(i), strokes: strokes(cells[i]) }));
  return said.length ? `${pair && kept.holder ? `${kept.holder}'s scores` : "Scores"}, ${said.join(", ")}.` : "";
}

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

/* ── A STROKE COPY STILL TO BE SENT, FOR A PLAYER THE PAGE DRAWS NO CARD FOR (24 Dec 2026) ──────────────────────────────
 *
 * The scorer of a group keeps a card for each of them, and only a card on the screen sends its copy. A partner moved to another
 * group, withdrawn, or with the card approved since is on that screen no more: the holes sat on the phone, or went to the next
 * page's refusal, and nobody was told. This finds those copies, by the record made beside each (`madeByKey`). One made before
 * there was a record says nothing of whose it is: it is left alone, on the phone.
 */

/** What a page knows of the stroke cards it draws. */
export type RoundCardsOnThePage = {
  /** The round on the screen. Null where there is no card to draw at all: then every round of the event is asked about. */
  stageId: string | null;
  /** Every player whose card on this phone is that screen's to send, or not to be sent from this phone at all. */
  drawn: readonly string[];
};

export type StrandedStrokeCopy = {
  key: string;
  stageId: string;
  /** Whose card it is for. */
  playerId: string;
  /** Who made it, by which door, and whose card, in words. */
  kept: KeptAs;
  card: KeptHole[];
  /** What the club held when it was made; null where the phone does not say. */
  read: KeptHole[] | null;
  /** The order of its presses, where it was kept with the copy. */
  from: SaveFrom | undefined;
};

const parsed = (raw: string | null): unknown => {
  try {
    return JSON.parse(raw ?? "null") as unknown;
  } catch {
    return null;
  }
};

/** The order kept beside a stroke copy, if it was made for this very card. */
function orderBeside(raw: string | null, card: readonly KeptHole[]): SaveFrom | undefined {
  const { card: of, from } = (parsed(raw) ?? {}) as { card?: unknown; from?: unknown };
  const same = Array.isArray(of) && of.length === card.length && card.every((v, i) => sameAnswer(v, of[i] as KeptHole));
  return same ? (orderOnACopy(from, card.length) ?? undefined) : undefined;
}

export function strandedCardsFor(reader: KeptReader, page: RoundCardsOnThePage, store: KeptStore): StrandedStrokeCopy[] {
  return keysOf(PENDING, store)
    .sort()
    .flatMap((key) => {
      const [stageId, playerId, ...more] = key.slice(PENDING.length).split(":");
      if (!stageId || !playerId || more.length > 0) return [];
      if (page.stageId !== null && page.stageId !== stageId) return [];
      if (page.drawn.includes(playerId)) return [];
      const kept = readKept(parsed(store.getItem(madeByKey(stageId, playerId))));
      if (!kept || kept.kind !== "card" || kept.by.stageId !== stageId || !keptFor(reader, kept)) return [];
      const card = parsed(store.getItem(key));
      if (!Array.isArray(card)) return [];
      const held = parsed(store.getItem(clubHeldKey(stageId, playerId)));
      return [{ key, stageId, playerId, kept, card: card as KeptHole[], read: Array.isArray(held) ? (held as KeptHole[]) : null, from: orderBeside(store.getItem(pressOrderKey(stageId, playerId)), card as KeptHole[]) }];
    });
}

/**
 * WHERE A COPY STILL TO BE SENT STANDS, for a match its page does not draw: said under whose match it is.
 *   sending   on its way, or waiting for a signal
 *   shown     made at the round code and read at My match, which does not send it
 *   later     the club cannot take it yet, and `why` is the door's own sentence
 *   waits     the same, and that sentence says all of it: what it waits for, and where the scores are until then
 *   code      the round code on this phone has ended
 */
export type NotSentYet = { is: "sending" | "shown" | "code" } | { is: "later" | "waits"; why: string };

/** `holder` is said where the ball is not the reader's own: null, or none, says whose match and no more. */
export function notSentYetWords(kept: Pick<KeptOnThePhone, "kind" | "names" | "holder">, now: NotSentYet): string {
  const what = kept.kind === "holes" ? "holes" : "scores";
  if (now.is === "waits") return now.why;
  if (now.is === "later") {
    const why = now.why.trim();
    return `The club cannot take these ${what} yet: ${why && !/[.!?]$/.test(why) ? `${why}.` : why} They are kept on this phone and sent again each time this page is opened.`;
  }
  if (now.is === "code") return `The round code on this phone has ended, so these ${what} cannot be sent. Enter the round code again and they are sent.`;
  if (kept.kind === "card") {
    return `This phone holds scores entered for ${kept.holder ? `${kept.holder}, who` : "a player who"} is not on your card page now. The club does not have them yet. They are being sent to the club.`;
  }
  const match = kept.names ? paired({ a: kept.names[0], b: kept.names[1] }) : "a match that is no longer on this page";
  return [
    `This phone holds ${what} entered${now.is === "shown" ? " at the round code" : ""} for ${kept.holder ? `${kept.holder} in ` : ""}${match}.`,
    "The club does not have them yet.",
    now.is === "shown" ? "Open the round code on this phone to send them." : "They are being sent to the club.",
  ].join(" ");
}

/**
 * The club TOOK that copy after all: which holes, and whose match. `whose` card of strokes it was: at the round code nobody is "you",
 * and a card of a round is its player's, by name.
 */
export function savedAfterAllWords(kept: KeptOnThePhone, whose: string): string {
  const { cells, read } = cellsHeld(kept);
  const differs = cells.flatMap((c, i) => ((c ?? null) !== (read[i] ?? null) ? [i] : []));
  const holes = (differs.length > 0 ? differs : cells.flatMap((c, i) => ((c ?? null) !== null ? [i] : []))).map((i) => holeNumber(i, kept.firstHole ?? 1));
  const listed = `${holes.length === 1 ? "hole" : "holes"} ${holesListed(holes)}`;
  const what = holes.length === 0 ? "this card" : kept.kind !== "holes" ? `${whose} ${holes.length === 1 ? "score" : "scores"} for ${listed}` : listed;
  return `The club saved ${what}${kept.names ? `${FOR}${paired({ a: kept.names[0], b: kept.names[1] })}` : ""}.`;
}
