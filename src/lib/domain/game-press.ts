import { MAX_EXPENSE_CENTS } from "./expenses";
import { STAKE_NOTE_MAX } from "./quick-match";
import { DERIVED_LABEL, isDerivedKind } from "./derived-games";
import { SCOPE_LABEL, type SkinsScope } from "./skins-pot";
import { changedElsewhere, clearedOverUnseen, judgePress, SEEN_MOST, typedOverUnseen, type Judged, type Saw, type SeenFact } from "./seen-figure";

/**
 * WHAT A PRESS OF A SIDE GAME OR A SKINS GAME SAYS IT IS (piece D of D19-UNTOUCHED-BOX: the Principal Engineer's "one press" design
 * and its Amendment, 23 Dec 2026; the Golf Product Lead's "Stake on Money", "Gaps decided", "Piece D: consent and wording" and "Piece
 * D: four more"). Pure: read by the two doors (`saveSideGame`, `saveSkinsPot`) and by the screens that press them.
 *
 * Every press of the two doors is exactly ONE of two things, and anything else is refused in words, nothing written:
 *
 *   { saw: { buyInCents, stakeNote } }   a stake box or the skins card's Save: what the person saw of what the game is played for,
 *                                        when they began typing ({ null, null }: nothing there). Rule 2 judges it. After an answer
 *                                        that never came, a LIST of those, the newest first (`Saw`; Golf, 23 Dec 2026, R1).
 *   { start: { playerIds } }             the start form: the game AND its people, written together or not at all. A start never
 *                                        re-prices a game standing under that name, his own included.
 *
 * TourneyHQ calculates and records money. It never moves it.
 */

/** What a person saw of what a game is played for: its stake and its note, one fact ("Piece D, Fable", 1). Null, null: nothing there. */
export type StakeSeen = { buyInCents: number | null; stakeNote: string | null };
export type GamePress = { saw: Saw } | { start: { playerIds: string[] } };
/** A press made where the screen showed no game of that kind: another nine on the skins card, a stake typed after "Removed". */
export const NOTHING_SEEN: { saw: StakeSeen } = { saw: { buyInCents: null, stakeNote: null } };

/**
 * What a stake box says of each figure it saw, given the one record it showed when typing began (`was`): that record's note beside its
 * own stake, or beside none; money the person sent herself has no note, which is how the club stores it (`stakeSent`).
 */
export const stakeSeenAs =
  (was: StakeSeen | undefined) =>
  (buyInCents: number): StakeSeen => ({ buyInCents, stakeNote: was?.buyInCents === buyInCents || buyInCents <= 0 ? (was?.stakeNote ?? null) : "" });

/** The most people one start may name, and the longest id: an id is a row id, never a sentence. */
const MOST_NAMED = 200;
const LONGEST_ID = 64;

/** `saw`: every record the press says it saw, the newest first; one, unless an answer was lost before it. Never empty. */
export type PressAsked = { kind: "saw"; saw: readonly StakeSeen[] } | { kind: "start"; playerIds: string[] };

const plainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const own = (o: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(o, key) && o[key] !== undefined;

/** One record of what a press saw of the stake and its note, each part as the club could store it; null for anything else. */
const stakeSeenOf = (s: unknown): StakeSeen | null => {
  if (!plainObject(s)) return null;
  const cents = s.buyInCents ?? null;
  const note = s.stakeNote ?? null;
  if (cents !== null && !(typeof cents === "number" && Number.isInteger(cents) && cents >= 0 && cents <= MAX_EXPENSE_CENTS)) return null;
  if (note !== null && !(typeof note === "string" && note.length <= STAKE_NOTE_MAX)) return null;
  return { buyInCents: cents, stakeNote: note };
};

/**
 * THE BOUNDARY: a `"use server"` export is a public endpoint and its types are erased, so the press is read here and nothing else of
 * it is trusted. A plain object that owns exactly ONE of `saw` and `start`; both, neither, an array or a string is null, and null is
 * answered with `UNCLEAR_GAME_PRESS`. It is only compared, never stored.
 *
 * `saw` is one record or, after an answer that never came, a list of them, the newest first (Golf, 23 Dec 2026, R1), read as every
 * other door reads it (`seenOf`, `services/seen-press.ts`): at most `SEEN_MOST`; a list whose newest is no record is not a clear
 * press, and any later one that is none is dropped, which can only refuse more.
 */
export function gamePressOf(raw: unknown): PressAsked | null {
  if (!plainObject(raw)) return null;
  const saw = own(raw, "saw");
  const start = own(raw, "start");
  if (saw === start) return null;
  if (saw) {
    const read: unknown[] = Array.isArray(raw.saw) ? raw.saw.slice(0, SEEN_MOST) : [raw.saw];
    const records = read.map(stakeSeenOf);
    return records.length > 0 && records[0] ? { kind: "saw", saw: records.filter((r): r is StakeSeen => r !== null) } : null;
  }
  const s = raw.start;
  if (!plainObject(s) || !Array.isArray(s.playerIds) || s.playerIds.length > MOST_NAMED) return null;
  if (!s.playerIds.every((id) => typeof id === "string" && id.length > 0 && id.length <= LONGEST_ID)) return null;
  // Repeats folded and order ignored: a set of people (Golf, "Gaps decided" (a)).
  return { kind: "start", playerIds: [...new Set(s.playerIds as string[])] };
}

/** Golf, "Gaps decided" (d): what an old page open across a release sends. Information style, never red. */
export const UNCLEAR_GAME_PRESS = "That was not a clear start or change. Reload the page and try again.";
/** A player's start whose list lacks him (Golf, "Piece D: consent and wording" 1; the design, A1 row 2). */
export const START_NEEDS_YOU = "A game you start has you in it. Reload the page and try again.";
/** An id that is not a confirmed player of this round's game (confirmed, SB-1k): the players door's words. */
export const NOT_IN_THIS_GAME = "Somebody you picked isn't in this game's group.";
/** Step 8's last case: other people's games hold the name, none of this kind (Golf, consent and wording, 2.2). Says nothing of them. */
export const NAME_TAKEN = "That name is taken by another game on this round. Give this one its own name.";
/**
 * "The cash is in", said of a player who has left the field (Golf Product Lead, 28 Dec 2026): one sentence for the side game, the
 * skins game and the contest. Somebody who leaves before play is out of the sweep and money handed over goes back to them, so no
 * stake is taken. Handing a stake back is never refused.
 */
export const NO_STAKE_FROM_OUTSIDE_THE_FIELD = "They are no longer in this tournament's field, so no stake is taken from them.";
/** A player's start may name only people who already hold a row under that name, in that store: the players doors' words. */
export const notAskedYet = (n: number): string =>
  n === 1
    ? "One of those players hasn't asked to join this game. They can put their own name down, then you can tick them in."
    : `${n} of those players haven't asked to join this game. They can put their own names down, then you can tick them in.`;

/** The start form's own sentences, at the door too ("Stake on Money" 1): a group's name, and a game of that kind he is not shown. */
export const groupNameIsTheirs = (name: string): string => `${name} is a group out on the course, and that game is theirs to run. Give yours its own name.`;
export const nameHeldByAGame = (label: string): string => `There is already a ${label.toLowerCase()} game called that on this round. Give this one its own name.`;

/** A side game's kind as a person says it ("Birdie pot"); the two games between sides by their own names. */
export const sideGameLabel = (kind: string): string => (isDerivedKind(kind) ? DERIVED_LABEL[kind] : kind === "match" ? "The match" : "Nassau");
/** A skins game as a person says it: "skins game", "net skins game", "Front 9 net skins game". */
export const skinsGameLabel = (net: boolean, scope: SkinsScope, nineHoleRound = false): string =>
  `${scope !== "full" && !nineHoleRound ? `${SCOPE_LABEL[scope]} ` : ""}${net ? "net " : ""}skins game`;
const withArticle = (label: string) => `${/^[aeiou]/i.test(label) ? "an" : "a"} ${label}`;

/** What a game is played for, in a sentence: "at $15 a player", "played for a pint", "with no stake" (never "$0 a player"). */
const playedFor = (held: { buyInCents: number; stakeNote: string }, money: (cents: number) => string): string =>
  held.buyInCents > 0 ? `at ${money(held.buyInCents)} a player` : held.stakeNote.trim() ? `played for ${held.stakeNote.trim()}` : "with no stake";

/** Where this person has the game's box, as a link (Golf, "Stake on Money" 1): the lock's `WayOut` shape. */
export type WhereToChange = { says: string; href: string };

/** The room as the sentence says it, and as the screen draws it as a link: one place, so the two cannot drift apart. */
export const roomOf = (where: WhereToChange): string => (where.says === "Winners & money" ? "Winners & money, under Groups' side games" : where.says);

/**
 * A START OVER A GAME STANDING UNDER THAT NAME (Golf, "Gaps decided" (b)): one sentence, true whoever started it, ending with the room
 * this person has its box in. "Larch four already has a Birdie pot at $15 a player. Change it on Side games."
 */
export function alreadyHas(name: string, label: string, held: { buyInCents: number; stakeNote: string }, where: WhereToChange, money: (cents: number) => string): string {
  return `${name} already has ${withArticle(label)} ${playedFor(held, money)}. Change it on ${roomOf(where)}.`;
}

/** The skins card's another nine, or a first Save, over a pot it never showed (Golf, consent and wording, 2.3). */
export function alreadyAPot(label: string, held: { buyInCents: number; stakeNote: string }, money: (cents: number) => string): string {
  return `There is already ${withArticle(label)} ${playedFor(held, money)}. Change it on its own card.`;
}

/** Another game with nothing on the card's buy-in: nothing is started (Golf, piece D 2). */
export const enterABuyIn = (scope: SkinsScope): string => `Enter a buy-in per player to start ${withArticle(`${SCOPE_LABEL[scope]} game`)}.`;

/** A press on a skins game the round no longer has: taken off, or turned into an All 18 game with its round. */
export const NO_SUCH_SKINS_GAME = "That skins game isn't on this round — it may already have been taken off. Reload the page to see its games.";

/**
 * A CARD IS ONE GAME (Golf, 25 Dec 2026). While Holes says anything but the card's `own`, its Save starts a second game, and the list
 * below is still the card's own. The button, the line that says whose list it is, and the line once the game is started: each once.
 */
export const anotherGameWords = (own: SkinsScope, chosen: SkinsScope): { start: string; whoseList: string; started: string } => ({
  start: `Start ${withArticle(`${SCOPE_LABEL[chosen]} game`)}`,
  whoseList: `Below is the ${SCOPE_LABEL[own]} game. To change who is in it, put Holes back to ${SCOPE_LABEL[own]}.`,
  started: `${SCOPE_LABEL[chosen]} game started. It has its own card.`,
});

/**
 * THE STAKE AND ITS NOTE ARE ONE FACT, judged by rule 2 (`judgePress`, never a second copy). "No game", "a game switched off" and
 * "nothing there" are one seen figure: there is nothing in any of them to write over.
 */
export const STAKE_FACT: SeenFact = {
  name: "stake",
  parts: ["buyInCents", "stakeNote"],
  decides: true,
  clean: (part, value) => (part === "buyInCents" ? (value === null || value === undefined ? 0 : Math.round(Number(value))) : String(value ?? "").trim()),
};

/**
 * A `saw` PRESS JUDGED (rule 2, `judgePress`, never a second copy), with the one case the ruling gives to rule 3: a note over a note,
 * no money stored, seen or sent ("Piece D, Fable" 1, SG-NT3). There the typed note saves whatever note it was typed over, because a
 * note decides nothing; every other change of what a game is played for asks what the person saw. `saw` is every record the press
 * saw (`gamePressOf`), the newest first, and each is judged by the same rule.
 */
export function judgeStake(
  held: { buyInCents: number; stakeNote: string },
  sent: Partial<{ buyInCents: number; stakeNote: string }>,
  saw: readonly StakeSeen[],
): Judged {
  const noteForNote = !!sent.stakeNote?.trim() && (sent.buyInCents ?? 0) === 0 && held.buyInCents === 0 && !!held.stakeNote.trim();
  const sawANote = (seen: StakeSeen) => (seen.buyInCents ?? 0) === 0 && !!seen.stakeNote?.trim();
  return judgePress([STAKE_FACT], held, sent, saw.map((seen) => (noteForNote && sawANote(seen) ? { ...seen, stakeNote: held.stakeNote } : { ...seen })));
}

/**
 * WHAT A PRESS SENDS, BY THE DOOR'S OWN MONEY-OR-NOTE RULE, before it is judged: a stake above zero sends the note as "" (the stake
 * replaces it); a note sends the stake as 0; a zero stake with no note sends the stake alone, so it never touches a note (SK-NT1). A
 * press with no stake at all sends nothing.
 */
export function stakeSent(cents: number | undefined, note: string): Partial<{ buyInCents: number; stakeNote: string }> {
  if (cents !== undefined && cents > 0) return { buyInCents: cents, stakeNote: "" };
  if (note) return { buyInCents: 0, stakeNote: note };
  return cents === undefined ? {} : { buyInCents: 0 };
}

/**
 * THE WORDS OF A `saw` PRESS REFUSED (Golf, "Piece D, Fable" 3 and 4; consent and wording 2.5): what is held now, said beside the box,
 * and what the person did. `held` null: the game was removed meanwhile.
 */
export function stakeRefusal(
  held: { buyInCents: number; stakeNote: string } | null,
  sent: Partial<{ buyInCents: number; stakeNote: string }>,
  money: (cents: number) => string,
): string {
  const typed = (sent.buyInCents ?? 0) > 0 ? money(sent.buyInCents!) : sent.stakeNote ? `"${sent.stakeNote}"` : "";
  if (!held) return typed ? `Removed on another screen. You typed ${typed}: type it again to start it again.` : "Removed on another screen.";
  if (held.buyInCents <= 0 && !held.stakeNote.trim()) {
    return typed ? `Switched off on another screen. You typed ${typed}: type it again to replace it.` : "Switched off on another screen.";
  }
  const now = held.buyInCents > 0 ? money(held.buyInCents) : `"${held.stakeNote.trim()}"`;
  if (typed) return typedOverUnseen(now, typed);
  return sent.buyInCents === 0 ? clearedOverUnseen(now) : changedElsewhere(now);
}

/**
 * RULE 4 FOR A START: the same stake, the same note and the same SET of people IN (confirmed) as the press names is the start that
 * stands, Started, nothing written. The one compare.
 */
export function sameStart(
  standing: { buyInCents: number; stakeNote: string; confirmed: readonly string[] },
  sent: { buyInCents: number; stakeNote: string; playerIds: readonly string[] },
): boolean {
  if (standing.buyInCents !== sent.buyInCents || standing.stakeNote.trim() !== sent.stakeNote.trim()) return false;
  const a = new Set(standing.confirmed);
  const b = new Set(sent.playerIds);
  return a.size === b.size && [...a].every((id) => b.has(id));
}
