/**
 * WHO A PRESS PUTS INTO A POT, AND WHO IT TAKES OUT (Golf Product Lead, 24 Dec 2026: third sheet 1a, fourth sheet 1b and 1d).
 *
 * Two people take stakes at two desks. Each tick is about one person's money in one collector's hand, so a save changes only the
 * names this person ticked or unticked, and everybody else stays as the club holds them. All three doors ask this file (a side game,
 * the skins, a contest), and both cards say with it who is in and has no box of their own.
 *
 * WHO HAS WON a contest is the other way about (the same sheet, 1b): two names is a tie, so it is refused in words and never merged.
 * What a page showed as the winner is read here too, because it rides on the same press.
 *
 * TourneyHQ records the money. It never moves it.
 */

/** Who one drawing of a page showed as a contest's winner, an empty list being a page that showed nobody; and who it showed as in its pot. */
export interface ShownAsWon {
  winnerIds: readonly string[];
  playerIds?: readonly string[];
}
/**
 * What rides with a press on who has won: the list its page showed, or after a lost answer several, the newest first. THE LAST IS THE
 * ONE THE PAGE DREW; any before it are this person's own presses whose answers never came (the seventh sheet, 3).
 */
export interface WinnersPress {
  saw: ShownAsWon | readonly ShownAsWon[];
}
/** Who one drawing of a page showed as IN a pot: the people in it, never the ticks; and, of a contest, who had won it. */
export interface ShownAsIn extends Partial<ShownAsWon> {
  playerIds: readonly string[];
}
/** What rides with a press on who is in: the list its page showed, or after a lost answer several, the newest first. */
export interface PotPress {
  saw: ShownAsIn | readonly ShownAsIn[];
}

const isName = (id: unknown): id is string => typeof id === "string" && id !== "";

/**
 * The lists of names a press says its page showed, the newest first. It comes from outside, so anything may be in it, and it never
 * throws. Null where nothing of it can be read. A list of any length is read, because a field is longer than a scorecard (`sawOf`
 * stops at 18, and is for a card's holes).
 */
function listsOf(press: unknown, key: "playerIds" | "winnerIds"): string[][] | null {
  if (typeof press !== "object" || press === null || !("saw" in press)) return null;
  const records: unknown[] = Array.isArray(press.saw) ? press.saw : [press.saw];
  const lists = records.flatMap((record): string[][] => {
    const ids: unknown = typeof record === "object" && record !== null ? (record as Record<string, unknown>)[key] : undefined;
    return Array.isArray(ids) ? [ids.filter(isName)] : [];
  });
  return lists.length > 0 ? lists : null;
}
/** Who a press says its page showed as IN. A page that showed NOBODY is `[[]]`, which is not null: that press only adds. */
export const shownLists = (press: unknown): string[][] | null => listsOf(press, "playerIds");
/** Who a press says its page showed as the WINNER. A page that showed nobody is `[[]]`, and is an answer; null says nothing of it. */
export const shownWinners = (press: unknown): string[][] | null => listsOf(press, "winnerIds");

/** The same people, whatever order they come in. */
export function samePeople(a: readonly string[], b: readonly string[]): boolean {
  const [one, other] = [new Set(a), new Set(b)];
  return one.size === other.size && [...one].every((id) => other.has(id));
}
/**
 * What a card sends of who it showed as the winner: every list it heard of (`saw`, the hook's, each a list a press of its own may have
 * stored), and LAST the one it has drawn, once. The door answers "who won it?" by the last alone, so it is put last here and nowhere else.
 */
export function endingWithTheDrawn(saw: unknown, drawn: readonly string[]): ShownAsWon[] {
  const before = (shownWinners({ saw }) ?? []).filter((ids) => !samePeople(ids, drawn));
  return [...before, drawn].map((winnerIds) => ({ winnerIds }));
}

/**
 * The names this press touched. One is touched when it differs between what was sent and ANY list shown: after a lost answer nobody
 * knows which of the lists the club holds, so all of them count. A name that is the same in every list was not touched, whoever has
 * come or gone since. In order, so two saves at once always write the same names in the same turn.
 */
export function namesTouched(sent: readonly string[], lists: readonly (readonly string[])[]): { added: string[]; takenOut: string[] } {
  const wanted = new Set(sent.filter(isName));
  const shown = lists.map((ids) => new Set(ids));
  const touched = [...new Set([...wanted, ...lists.flat()])].filter((id) => shown.some((ids) => ids.has(id) !== wanted.has(id))).sort();
  return { added: touched.filter((id) => wanted.has(id)), takenOut: touched.filter((id) => !wanted.has(id)) };
}

/** Somebody whose stake is in a pot and who has no box in the list it is ticked from. */
export interface StakeKept {
  id: string;
  name: string;
  /** No longer a confirmed player of the tournament. False: still in it, and drawn in another group now. */
  left: boolean;
}

/**
 * EVERYBODY WHOSE STAKE IS IN HAS A BOX, because only a box takes a stake out. Having left, or teeing off in another group, is not a
 * refund. These are the ones the list itself (`boxIds`) does not show.
 */
export function stakesKept(entrantIds: readonly string[], boxIds: readonly string[], players: readonly { id: string; name: string; status: string }[]): StakeKept[] {
  const entered = new Set(entrantIds);
  const boxes = new Set(boxIds);
  return players.filter((p) => entered.has(p.id) && !boxes.has(p.id)).map((p) => ({ id: p.id, name: p.name, left: p.status !== "confirmed" }));
}

/** What a press that takes the winner out of a contest's pot says first: the win goes with the stake (`setContestEntrants`, `setPotExcluded`). */
export const winGoesTooWords = (name: string): string => `${name} is named the winner, and that is taken off too.`;

/**
 * What their chip asks before it takes them out (Golf Product Lead, 24 Dec 2026, sixth sheet): once out they have no chip, and the doors
 * refuse them as a new name, so no screen can put them back. `winGoesToo`: they are named the winner, and this press takes that off.
 */
export const takeOutWords = ({ name }: StakeKept, winGoesToo: boolean): string =>
  `Take ${name} out only if you gave the stake back. This cannot be undone here.${winGoesToo ? ` ${winGoesTooWords(name)}` : ""}`;

/** The winner's chip of somebody who has left: what was measured stands, so they can still be named, and still be taken off. */
export const hasLeftName = (name: string): string => `${name} — left`;

/** The name on that box or chip: who it is, and why they are not with the others. */
export const stakeKeptName = ({ name, left }: StakeKept): string => (left ? `${name} — left, stake kept` : `${name} — not in this group now, stake kept`);
