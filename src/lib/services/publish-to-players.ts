import "server-only";
import { prisma } from "../db";
import { publishToPlayers } from "../domain/publish-to-players";
import { parseTeeSheet } from "../domain/tee-sheet";
import { firstHoleForRound } from "../domain/hole-number";
import { tournamentStatusNow } from "./tournament-status";
import { notifyTeeTimesPublished } from "./tee-time-notify";
import { logAudit } from "./action-shared";

/**
 * PUBLISH TO PLAYERS, DONE (S4 slice 1, 9 Dec 2026; the rule is `domain/publish-to-players.ts`).
 *
 * NOT A DOOR. No `"use server"`, no session read, no gate: the Organizer's door (`adminForPress(shownEventId)`, slice 2)
 * decides WHO may press and which tournament was shown, then calls this with that tournament. Called by nothing yet.
 *
 * In ONE transaction, Event first (the lock order `lockEventFirst` keeps, docs/claude/lock-scopes.md):
 *
 *   1. the tournament goes live, stamped `launchedAt`, by a CONDITIONAL write (`status` still the pre-launch one the rule
 *      judged). A second press
 *      that read the tournament before the first one wrote finds the row already moved, writes nothing more and sends
 *      nothing: the double press and the race are one refusal (`launchNow` had no transaction and no condition);
 *   2. the role grant launch already makes (every non-staff account on the event becomes a player);
 *   3. each sheet the rule chose (`sheetsThePressPublishes`) is published, each by its own conditional write
 *      (`teeSheetPublished` still false, a sheet saved), so a sheet published from Tee times a moment earlier is not
 *      announced twice.
 *
 * AFTER the commit, the existing tee-time notice (`notifyTeeTimesPublished`, `firstPublish: true`) once per sheet THIS
 * press moved from hidden to shown, and nothing on any other edge. It never throws, so a failed push cannot undo a
 * publish. The notice carries a time, a hole and the tournament's name, and opens `/me`: never a round code, a share
 * token or a sign-in link. The demo club is told nothing: `sendPushTo` refuses it at the wire (`demoRefusesMessage`).
 *
 * Cup lineups are not touched (`Stage.lineupPublished`): each session's lineup is announced by its own press.
 */

/** Said when the tournament had already been published by the time this press wrote. */
export const ALREADY_PUBLISHED = "This tournament has already been published to players, so there is nothing to publish.";

export type PublishResult = { ok: true; published: string[] } | { ok: false; error: string };

/**
 * `at` is the instant to stamp as `launchedAt`: an instant, not a club's day, passed in so the caller (and a test)
 * says it. `published` lists the labels of the sheets this press moved from hidden to shown.
 */
export async function publishToPlayersNow(eventId: string, at: Date): Promise<PublishResult> {
  const told = await tournamentStatusNow(eventId);
  if (!told) return { ok: false, error: "This tournament could not be found." };
  const answer = publishToPlayers({ status: told.facts.status, launchRefusal: told.status.refusals.launch, rounds: told.facts.rounds });
  if (!answer.ok) return { ok: false, error: answer.refusal };

  // The one tee-sheet rule (`teeSheetChangeAllowed`) is not asked again here, and that is a fact, not a gap: it shuts a
  // sheet only once the tournament is COMPLETED, and the rule above has already refused anything launched.

  const moved = await prisma.$transaction(async (tx) => {
    // Compare-and-set on the status the rule judged (a pre-launch one, or it would have refused): a press that read the
    // tournament before another press wrote finds the row moved and writes nothing.
    const live = await tx.event.updateMany({
      where: { id: eventId, status: told.facts.status },
      data: { status: "live", launchedAt: at },
    });
    if (live.count === 0) return null;
    await tx.account.updateMany({
      where: { eventId, role: { notIn: ["admin", "assistant"] } },
      data: { role: "player" },
    });
    const shown: string[] = [];
    for (const sheet of answer.publishSheets) {
      const one = await tx.stage.updateMany({
        where: { id: sheet.id, eventId, teeSheetPublished: false, NOT: { teeSheet: "" } },
        data: { teeSheetPublished: true },
      });
      if (one.count === 1) shown.push(sheet.id);
    }
    // Read under this transaction's own row locks, so the sheet announced is the sheet published.
    return shown.length === 0
      ? []
      : tx.stage.findMany({ where: { eventId, id: { in: shown } }, select: { id: true, teeSheet: true, holes: true, nine: true } });
  });
  if (moved === null) return { ok: false, error: ALREADY_PUBLISHED };

  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { name: true } });
  // In play order: the rule's list is, and a lookup by `id: { in }` has no order.
  const published = answer.publishSheets.filter((s) => moved.some((m) => m.id === s.id));
  for (const sheet of published) {
    const row = moved.find((m) => m.id === sheet.id)!;
    const next = parseTeeSheet(row.teeSheet ?? "");
    if (!next) continue;
    await notifyTeeTimesPublished({
      eventId,
      stageId: sheet.id,
      previous: null,
      next,
      firstPublish: true,
      roundLabel: sheet.label,
      eventName: event?.name ?? "",
      firstHole: firstHoleForRound(row),
    });
  }

  const labels = published.map((s) => s.label).filter(Boolean);
  await logAudit(
    eventId,
    "tournament-launched",
    `Published the tournament to players. Setup is locked; a committee correction opens one part of it.${
      published.length === 0 ? "" : labels.length > 0 ? ` Tee times published: ${labels.join(", ")}.` : " The tee times were published."
    }`,
  );
  return { ok: true, published: published.map((s) => s.label) };
}
