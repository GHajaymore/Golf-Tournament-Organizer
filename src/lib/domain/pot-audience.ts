import { parseTeeSheet } from "./tee-sheet";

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
 * Two deliberate fallbacks, both to the field rather than to nobody:
 *
 *  - a groupKey naming no group on the sheet — the key is an ad-hoc game
 *    rather than a fourball (a redraw no longer reaches here with a group's
 *    OPT-OUT game: `groupGameToKeep` below writes its people down first);
 *  - a group whose players are all gone from the confirmed field.
 *
 * Stranding a pot is the worse failure of the two. A pot has to settle to
 * somebody or the ledger does not balance, and money nobody can reach is worse
 * than money reaching too many people — the second is visible and arguable,
 * the first just disappears.
 *
 * ONE EXCEPTION, ahead of both: a game whose people were written down
 * (`SideGame.offeredTo`, A2.5) is offered to exactly them, whatever the sheet
 * says now, narrowed to the confirmed field and never widened. Required, so a
 * reader cannot forget it: pass the game's `offeredTo`, or `[]` for a pot that
 * has none (skins, contests).
 */
export function potAudience(
  groupKey: string,
  teeSheetJson: string,
  fieldIds: string[],
  offeredTo: readonly string[] | null,
): string[] {
  if (offeredTo && offeredTo.length > 0) {
    const inField = new Set(fieldIds);
    return offeredTo.filter((id) => inField.has(id));
  }
  const key = (groupKey ?? "").trim();
  if (!key) return fieldIds;

  const group = parseTeeSheet(teeSheetJson ?? "")?.groups.find((g) => g.name === key);
  if (!group) return fieldIds;

  // Narrowed to the confirmed field, so a name left on a stale sheet — a
  // player who withdrew after it was published — cannot be staked in a bet.
  const inField = new Set(fieldIds);
  const members = group.playerIds.filter((id) => inField.has(id));
  return members.length > 0 ? members : fieldIds;
}

/**
 * A GROUP'S GAME KEEPS THE PEOPLE WHO AGREED TO IT, WHATEVER A REDRAW DOES TO
 * THE GROUP (money finding A2.5, 8 Dec 2026).
 *
 * `potAudience` reads a group's game LIVE from the sheet, by the group's NAME.
 * In opt-out mode the audience is the membership, so a redraw that took
 * "Group 3" off the sheet entered the whole field in Group 3's $5 birdie pot
 * (the fallback above), and one that made "Group 3" four other people moved the
 * pot to them. Either way people were charged for a game they never agreed to,
 * and the people who did agree could be dropped from it.
 *
 * So the change to the sheet is where the game's people are written down: this
 * answers, for one game, the players it must keep — the audience on the sheet
 * BEFORE the change — or null when nothing needs keeping:
 *
 *  - not a group's game (empty key), or a key the old sheet did not name as a
 *    group (an ad-hoc game, already the field's to join);
 *  - the old group had nobody left in the field (it was already the field);
 *  - the change leaves the same people under that name.
 *
 * Asked with the same `potAudience`, so "who was in it" is the reader's own
 * answer and cannot drift from what the money screens showed before the change.
 * The answer is stored as the game's `offeredTo`: WHO IT IS OFFERED TO, never a
 * paid stake (Golf Pro ruling 3: a player kept by silence stays in by silence,
 * so a no-show still owes nothing, and only a stake somebody recorded stands).
 */
export function groupGameToKeep(
  groupKey: string,
  beforeJson: string,
  afterJson: string,
  fieldIds: string[],
): string[] | null {
  const key = (groupKey ?? "").trim();
  if (!key) return null;
  const group = parseTeeSheet(beforeJson ?? "")?.groups.find((g) => g.name === key);
  if (!group) return null;
  const inField = new Set(fieldIds);
  if (!group.playerIds.some((id) => inField.has(id))) return null;

  const before = potAudience(key, beforeJson, fieldIds, []);
  const after = new Set(potAudience(key, afterJson, fieldIds, []));
  const same = before.length === after.size && before.every((id) => after.has(id));
  return same ? null : before;
}

/**
 * WHO MAY BE TICKED IN to a group's game — the doors (the entrant picker, a
 * player's own "I'm in"), not the money.
 *
 * For a game nobody has written down, the same as `potAudience`. For one whose
 * people were kept through a redraw, those people AND whoever the sheet now puts
 * in the group: a player added to the group later is offered the game and is in
 * only when ticked In (Golf Pro ruling 2), never by silence, because the money
 * reads `potAudience`, which is the kept people alone. When the group's name is
 * gone from the sheet, only the kept people: a redraw never opens a group's game
 * to the field.
 */
export function potDoorAudience(
  groupKey: string,
  teeSheetJson: string,
  fieldIds: string[],
  offeredTo: readonly string[] | null,
): string[] {
  const kept = potAudience(groupKey, teeSheetJson, fieldIds, offeredTo);
  if (!offeredTo || offeredTo.length === 0) return kept;
  const key = (groupKey ?? "").trim();
  const group = parseTeeSheet(teeSheetJson ?? "")?.groups.find((g) => g.name === key);
  if (!key || !group) return kept;
  const inField = new Set(fieldIds);
  const joined = group.playerIds.filter((id) => inField.has(id) && !kept.includes(id));
  return [...kept, ...joined];
}
