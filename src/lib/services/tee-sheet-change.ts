import "server-only";
import { clubToday } from "../domain/club-clock";
import { movedOutOfTheirGroup, movedPlayersNote, teeSheetChangeAllowed, teeSheetChangeFactsOf, teeSheetChangedLine, teeSheetDoors, teeSheetWarnWords, toldCount, type TeeSheetChangeAsk, type TeeSheetDoors, type TeeSheetVerdict } from "../domain/tee-sheet-change";
import type { TeeSheet } from "../domain/tee-sheet";
import { logAudit } from "./action-shared";
import { prisma } from "../db";
import { peopleToKeepTheGameWith } from "../domain/pot-audience";
import { zoneOfEvent } from "./club-clock";
import { tournamentFactsFor } from "./tournament-facts";

/**
 * THE SERVER'S DOOR TO THE ONE TEE-SHEET RULE (`domain/tee-sheet-change.ts`,
 * J12, state machine PR 7c).
 *
 * Every action that writes a tee sheet — `saveTeeSheet`, `setTeeSheetPublished`,
 * `placeInTeeGroup`, `moveInTeeSheet`, `replaceInTeeSheet` — asks
 * `teeSheetVerdictFor` in place of the field rule, so a refusal has one
 * spelling and is RETURNED, never thrown (state machine J10). The facts are the
 * state machine's own, told the club's day, never the server's. The screen asks
 * the same function (`teeSheetDoorsFor`), so a control is never offered that the
 * action refuses.
 */
export async function teeSheetVerdictFor(eventId: string, stageId: string, ask: TeeSheetChangeAsk): Promise<TeeSheetVerdict | null> {
  const facts = await tournamentFactsFor(eventId, clubToday(await zoneOfEvent(eventId)));
  const one = facts ? teeSheetChangeFactsOf(facts, String(stageId)) : null;
  return one ? teeSheetChangeAllowed(one, ask) : null;
}

/** Every change's refusal for one round, for the screen that draws its controls before they are pressed. */
export async function teeSheetDoorsFor(eventId: string, stageId: string): Promise<TeeSheetDoors | null> {
  const facts = await tournamentFactsFor(eventId, clubToday(await zoneOfEvent(eventId)));
  const one = facts ? teeSheetChangeFactsOf(facts, String(stageId)) : null;
  return one ? teeSheetDoors(one) : null;
}

/**
 * AFTER A CHANGE TO A PUBLISHED SHEET HAS BEEN MADE: the warning to say, and the
 * Recent changes line (by count, so no name is stored). Null where the sheet was
 * not out, or the verdict has nothing to say.
 */
export async function afterTeeSheetChange(
  eventId: string,
  verdict: TeeSheetVerdict | null,
  /** The round's label, and which round, so its group games are kept with their people (`keepGroupGamesWithTheirPeople`). */
  round: { label: string; stageId: string },
  sheets: { previous: TeeSheet | null; next: TeeSheet | null },
): Promise<string | null> {
  await keepGroupGamesWithTheirPeople(eventId, round.stageId, sheets);
  if (!verdict || !verdict.ok || !verdict.warn) return null;
  const told = verdict.warn === "told" && sheets.next ? toldCount(sheets.previous, sheets.next) : 0;
  const detail = verdict.warn === "told" ? teeSheetChangedLine(round.label, told) : `${round.label ? `${round.label} tee` : "The tee"} sheet was hidden from players after publish.`;
  await logAudit(eventId, "tee-sheet.changed", detail);
  const cost = verdict.warn === "told" ? await whatAMoveCanCost(eventId, round.stageId, sheets) : "";
  return [teeSheetWarnWords(verdict.warn, told), cost].filter(Boolean).join(" ");
}

/** The sentence for a shown sheet some players changed groups on (`movedPlayersNote`), or "". Nobody moved: nothing is read for it. */
async function whatAMoveCanCost(eventId: string, stageId: string, sheets: { previous: TeeSheet | null; next: TeeSheet | null }): Promise<string> {
  const moved = movedOutOfTheirGroup(sheets.previous, sheets.next);
  if (moved.length === 0) return "";
  const [stage, players, zone] = await Promise.all([
    prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { playedOn: true } }),
    prisma.player.findMany({ where: { eventId, id: { in: moved } }, select: { name: true } }),
    zoneOfEvent(eventId),
  ]);
  return movedPlayersNote({ moved: players.map((p) => p.name), day: stage?.playedOn ?? "", today: clubToday(zone) });
}

/**
 * A REDRAW MOVES TEE TIMES, NEVER A GAME (D19-REDRAW-GAME; Golf Pro, 8 Dec 2026). Before a sheet saved over a group changes
 * who is in it, each of the round's group games still read off the sheet is written down with the people it was agreed
 * between (`SideGame.agreedWith`, the rule in `peopleToKeepTheGameWith`). Run by every writer of a sheet through
 * `afterTeeSheetChange`, published or not, so Save, Put in group, Move and Replace all keep it. Somebody the redraw puts
 * in the group is out until ticked in, and a no-show owes nothing unless his stake was recorded (`potMembership`).
 */
async function keepGroupGamesWithTheirPeople(
  eventId: string,
  stageId: string,
  sheets: { previous: TeeSheet | null; next: TeeSheet | null },
): Promise<void> {
  if (!sheets.previous || !sheets.next || sheets.previous.groups.length === 0) return;
  const games = await prisma.sideGame.findMany({
    where: { eventId, stageId },
    select: { id: true, groupKey: true, agreedWith: true },
  });
  for (const game of games) {
    const keep = peopleToKeepTheGameWith(game, sheets);
    // Null for the field's game and one already agreed: `agreedWith` is written once and never moved by a later sheet.
    if (keep) await prisma.sideGame.update({ where: { id: game.id }, data: { agreedWith: keep } });
  }
}
