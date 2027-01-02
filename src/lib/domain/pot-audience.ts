import { parseTeeSheet, type TeeSheet } from "./tee-sheet";

/**
 * WHICH GAMES A PLAYER IS SHOWN (Golf Product Lead, 14 Dec 2026): the field's pots, his own group's, and any game he is in or
 * has asked into. Nothing of another group's, not even a count: another fourball's game is their business. Staff settle the
 * day, so they are never asked this and see every pot.
 *
 * Built on `potAudience`, so the screen and the money give one answer. Where a key names no group on the sheet (a bet between
 * friends, a group renamed by a redraw) the pot falls back to the field only to be settled: an everyone-in one has him in it,
 * and is shown; one people put their names down for is shown to the people whose names are down.
 */
export function seesPot(pot: {
  groupKey: string;
  teeSheetJson: string;
  fieldIds: string[];
  entryMode: string;
  /** Every entry of his in this event. Nobody's is a person watching: the field's pots and no other. */
  mine: readonly string[];
  /** Everyone with a row on the pot: in it, or asked. */
  entrantIds: readonly string[];
  /**
   * Who a side game was agreed between (`SideGame.agreedWith`, `groupOfGame`). A skins game under a group's name follows the
   * people who agreed a game under that name (`agreedUnderTheName`); a contest has none.
   */
  agreedWith?: readonly string[];
}): boolean {
  const key = (pot.groupKey ?? "").trim();
  if (!key) return true;
  const me = new Set(pot.mine);
  if (pot.entrantIds.some((id) => me.has(id))) return true;
  const game = { groupKey: key, agreedWith: pot.agreedWith ?? [] };
  const group = groupOfGame(game, pot.teeSheetJson);
  if (group) return group.some((id) => me.has(id));
  return pot.entryMode === "opt-out" && potAudience(game, pot.teeSheetJson, pot.fieldIds).some((id) => me.has(id));
}

/**
 * THE PEOPLE A GROUP'S GAME IS BETWEEN (Golf Pro, 8 Dec 2026, on #1582): a side game is an agreement between people, not a
 * property of a tee time. So a redraw moves tee times and never the game:
 *   1. it stays with the people who agreed it, wherever they tee off (`agreedWith`, written from the sheet as it stood the
 *      first time a sheet was saved over the group: `keepGroupGamesWithTheirPeople`);
 *   2. somebody drawn into the group afterwards is OUT until ticked in (a row of his own: `potMembership`);
 *   3. a no-show is out and owes nothing unless his stake was recorded (`potMembership`'s `played`).
 * Before any redraw `agreedWith` is empty and the group is the sheet's, which is the same people. Null for the field's game
 * (no key), and for a key that names no group on the sheet and was never agreed by one (a bet between friends). Every
 * reader of a group's game asks this, money and screen alike, so a redraw cannot move the game for one and not another.
 */
export function groupOfGame(game: { groupKey: string; agreedWith: readonly string[] }, teeSheetJson: string): readonly string[] | null {
  const key = (game.groupKey ?? "").trim();
  if (!key) return null;
  if (game.agreedWith.length > 0) return game.agreedWith;
  const group = parseTeeSheet(teeSheetJson ?? "")?.groups.find((g) => g.name === key);
  return group ? group.playerIds : null;
}

/**
 * THE PEOPLE A NAME'S GAMES WERE AGREED BETWEEN, on one round (Golf Product Lead, 28 Dec 2026). One name is one set of people:
 * four who agree a Nassau and skins on the first tee are the same four for both, so a skins game under a group's name is SHOWN
 * to, and RUN by, the people who agreed a side game under that name, and not whoever a redraw put in the group since. Where two
 * games under the name were agreed between different people (`sets` is 2 or more), it is everybody who agreed either. Two that
 * differ only by somebody who has left the field are one set: the people still playing are the same people.
 *
 * Three things it keeps:
 *   1. sight and standing only, never a stake: nobody is IN a skins game but by a row of their own, and no reader of the money
 *      asks this for who pays;
 *   2. only side games of the SAME round and the SAME name, and only ones agreed between people (`agreedWith` not empty);
 *   3. only people still in the field (`fieldIds`), as `potAudience` cuts a group.
 * `sets` 0: no game under the name was agreed between people, and the reader asks the sheet as before.
 */
export function agreedUnderTheName(
  sideGames: readonly { stageId: string; groupKey: string; agreedWith: readonly string[] }[],
  game: { stageId: string; groupKey: string },
  fieldIds: readonly string[],
): { people: string[]; sets: number } {
  const key = (game.groupKey ?? "").trim();
  if (!key) return { people: [], sets: 0 };
  const agreed = sideGames.filter((g) => g.stageId === game.stageId && (g.groupKey ?? "").trim() === key && g.agreedWith.length > 0);
  const inField = new Set(fieldIds);
  const sets = new Set(agreed.map((g) => g.agreedWith.filter((id) => inField.has(id)).sort().join(" ")));
  // An agreement everybody has left is nobody's second word, and is still an agreement.
  if (sets.size > 1) sets.delete("");
  const people = [...new Set(agreed.flatMap((g) => g.agreedWith))].filter((id) => inField.has(id));
  return { people, sets: sets.size };
}

/**
 * WHO TO KEEP A GROUP'S GAME WITH, as a sheet is saved over it (Golf Pro, 8 Dec 2026, ruling 1). Null where nothing is to be
 * written: the field's game, one already agreed (`agreedWith` is set once and never moved by a sheet), a key the sheet it
 * stood on never named, a sheet taken down (nothing redrawn), or a group still the same people. Otherwise the people the
 * group was when the game was agreed, from the sheet as it stood BEFORE this change, so `groupOfGame` answers the same after
 * the redraw as before it.
 */
export function peopleToKeepTheGameWith(
  game: { groupKey: string; agreedWith: readonly string[] },
  sheets: { previous: TeeSheet | null; next: TeeSheet | null },
): string[] | null {
  const key = (game.groupKey ?? "").trim();
  if (!key || game.agreedWith.length > 0 || !sheets.previous || !sheets.next) return null;
  const before = sheets.previous.groups.find((g) => g.name === key);
  if (!before || before.playerIds.length === 0) return null;
  const after = sheets.next.groups.find((g) => g.name === key);
  const same = !!after && after.playerIds.length === before.playerIds.length && before.playerIds.every((id) => after.playerIds.includes(id));
  return same ? null : [...before.playerIds];
}

/**
 * Who a pot is OFFERED to — which is not the same as who is in it.
 *
 * `potMembership` answers "who is in", from the audience and each player's own
 * decision. This answers the question before it, and in OPT-OUT mode the two
 * collapse: the audience IS the membership, because nobody has to tick
 * anything. Get this wrong there and a fourball's £5 birdie pot enters every
 * player in the tournament and charges each of them a stake they never agreed
 * to — money appearing in a stranger's settle-up.
 *
 * The club's game is offered to the field. A group's game is offered to the
 * players in that group, read from the round's published tee sheet, because
 * the sheet is the only record of who is playing with whom.
 *
 * One deliberate fallback to the field rather than to nobody: a groupKey
 * naming no group on the sheet — a redraw renamed them, or the key is an
 * ad-hoc bet rather than a fourball. A group whose players have all left the
 * field holds nobody: its game is nobody else's, and a paid stake still settles.
 *
 * Stranding a pot is the worse failure of the two. A pot has to settle to
 * somebody or the ledger does not balance, and money nobody can reach is worse
 * than money reaching too many people — the second is visible and arguable,
 * the first just disappears.
 */
export function potAudience(
  /**
   * Which game: its key and who it was agreed between (`groupOfGame`). REQUIRED whole, so no reader can read a group's
   * game off the sheet as it is now and hand it to whoever a redraw put there. A skins pot is ticked in by name and has
   * nobody agreed: `[]`.
   */
  game: { groupKey: string; agreedWith: readonly string[] },
  teeSheetJson: string,
  fieldIds: string[],
): string[] {
  const key = (game.groupKey ?? "").trim();
  if (!key) return fieldIds;

  const group = groupOfGame(game, teeSheetJson);
  if (!group) return fieldIds;

  // Narrowed to the confirmed field, so a name left on a stale sheet — a
  // player who withdrew after it was published — cannot be staked in a bet.
  const inField = new Set(fieldIds);
  return group.filter((id) => inField.has(id));
}
