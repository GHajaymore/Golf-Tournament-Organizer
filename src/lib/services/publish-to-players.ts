import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { publishedSaid, publishToPlayers } from "../domain/publish-to-players";
import { groupSizeRefusal, parseTeeSheet } from "../domain/tee-sheet";
import { storedSheetToShow, type SheetToShow } from "../domain/tee-sheet-moves";
import { firstHoleForRound } from "../domain/hole-number";
import { ALREADY_LAUNCHED } from "../domain/tournament-status";
import { tournamentStatusNow } from "./tournament-status";
import { notifyTeeTimesPublished } from "./tee-time-notify";
import { afterTeeSheetChange } from "./tee-sheet-change";
import { mustHaveAGroup, sheetCutRefusal, sheetFieldFor, unplacedOnSheet } from "./sheet-field";
import { NO_BRACKET_YET, allowanceOfEvent, longEventRefusal } from "./event-limit";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "./round-cards";
import { logAudit } from "./action-shared";
import { actorName } from "./confirm-again";
import { flightsNotFixedYet, leaversOutOfTheFlights } from "./knockout-result";
import { launchCardsRefusal } from "../domain/round-card-status";
import { roundsMissingCards } from "./round-card-lines";

/**
 * PUBLISH TO PLAYERS, DONE (S4 slice 1, 9 Dec 2026; the rule is `domain/publish-to-players.ts`).
 *
 * NOT A DOOR. No `"use server"`, no session read, no gate: the Organizer's door (`publishToPlayers(shownEventId)` in
 * `app/actions/tournament.ts`, through `adminForPress`) decides WHO may press and which tournament was shown, then calls
 * this with that tournament. It is the only caller (`launch-facts-built-once.test.ts`).
 *
 * A SHEET IS ASKED WHAT TEE TIMES' OWN PUBLISH ASKS: whether it holds somebody who missed the cut (`sheetCutRefusal`), then
 * the size of its groups against today's field (`groupSizeRefusal`), so this press cannot show players a sheet that button
 * refuses. Refused whole: nothing is published.
 *
 * A SHEET THAT GIVES SOMEBODY IN ITS FIELD NO GROUP IS LEFT AS IT IS, AND NEVER REFUSES THE PRESS (golf ruling 1, 28 Dec 2026). The rule
 * leaves it out of its list; each one on the list is asked once more as it is shown (`showSaved`), so a player entered since is
 * counted, and a group with nobody in it is taken off as Tee times' own Publish takes it off (`storedSheetToShow`).
 *
 * In ONE transaction, Event first (the lock order `lockEventFirst` keeps, docs/claude/lock-scopes.md):
 *
 *   1. the tournament goes live, stamped `launchedAt`, by a CONDITIONAL write (`status` still the pre-launch one the rule
 *      judged). A second press
 *      that read the tournament before the first one wrote finds the row already moved, writes nothing more and sends
 *      nothing: the double press and the race are one refusal (`launchNow` had no transaction and no condition);
 *   2. the role grant launch already makes (every non-staff account on the event becomes a player);
 *   3. each sheet the rule chose (`sheetsThePressPublishes`) is published, each by its own conditional write
 *      (`teeSheetPublished` still false, the sheet still the one judged), so a sheet published from Tee times a moment earlier is not
 *      announced twice.
 *
 * AFTER the commit, the existing tee-time notice (`notifyTeeTimesPublished`, `firstPublish: true`) once per sheet THIS
 * press moved from hidden to shown, and nothing on any other edge. It never throws, so a failed push cannot undo a
 * publish. The notice carries a time, a hole and the tournament's name, and opens `/me`: never a round code, a share
 * token or a sign-in link. The demo club is told nothing: `sendPushTo` refuses it at the wire (`demoRefusesMessage`).
 *
 * THE COURSE CARDS ARE ASKED AGAIN UNDER THE LOCK (M14a, 27 Dec 2026). The rule above was judged on a read made before the
 * tournament was held, and a card save holds every tournament at its course while it writes: a Publish that waited behind one went
 * live on a round whose stroke index had just been emptied. So launch's own card question (`roundsMissingCards`, the reader the gate
 * is built from) is asked once more on the transaction, straight after the lock and before anything is written, and refused in the
 * gate's own words (`launchCardsRefusal`). The other order is the card save's to refuse (`cardStillNeeded`).
 *
 * A KNOCKOUT WITH NO BRACKET IN IT stops being a long event here (`runsOverWeeks`), so the plan's limit is asked in this
 * transaction before anything is written: with another tournament in the club's one place it is refused, and nothing is published.
 *
 * Cup lineups are not touched (`Stage.lineupPublished`): each session's lineup is announced by its own press.
 */

/** The machine's own sentence, said when the tournament had already been published by the time this press wrote. */
export const ALREADY_PUBLISHED = ALREADY_LAUNCHED;

export type PublishResult = { ok: true; published: string[]; said: string } | { ok: false; error: string };

/**
 * `at` is the instant to stamp as `launchedAt`: an instant, not a club's day, passed in so the caller (and a test)
 * says it. `published` lists the labels of the sheets this press moved from hidden to shown; `said` is the line the screen
 * shows, from what was done (`publishedSaid`).
 */
export async function publishToPlayersNow(eventId: string, at: Date): Promise<PublishResult> {
  const told = await tournamentStatusNow(eventId);
  if (!told) return { ok: false, error: "This tournament could not be found." };
  const answer = publishToPlayers({ status: told.facts.status, launchRefusal: told.status.refusals.launch, rounds: told.facts.rounds });
  if (!answer.ok) return { ok: false, error: answer.refusal };

  // The one tee-sheet rule (`teeSheetChangeAllowed`) is not asked again here, and that is a fact, not a gap: it shuts a
  // sheet only once the tournament is COMPLETED, and the rule above has already refused anything launched.

  const refused = await sheetRefusal(eventId, answer.publishSheets);
  if (refused) return { ok: false, error: refused };

  const allowance = await allowanceOfEvent(eventId);
  const actor = await actorName();
  let ofThePrizes = "";
  const moved = await refusedIfBusy(() => prisma.$transaction(async (tx) => {
    await lockEventFirst(tx, eventId);
    // Launch's card question, asked again now that the tournament is held (M14a): a card emptied while this press was being read.
    const bare = launchCardsRefusal(await roundsMissingCards(eventId, tx));
    if (bare) return { ok: false as const, error: bare };
    if (await longEventRefusal(tx, allowance, eventId, { published: true })) return { ok: false as const, error: NO_BRACKET_YET };
    // A straight knockout's flights are fixed by this press: a flight those who have left it have emptied stays empty.
    const flightsOpen = await flightsNotFixedYet(tx, eventId);
    // Compare-and-set on the status the rule judged (a pre-launch one, or it would have refused): a press that read the
    // tournament before another press wrote finds the row moved and writes nothing.
    const live = await tx.event.updateMany({
      where: { id: eventId, status: told.facts.status },
      data: { status: "live", launchedAt: at },
    });
    if (live.count === 0) return null;
    if (flightsOpen) ofThePrizes = await leaversOutOfTheFlights(tx, eventId, "published", actor);
    await tx.account.updateMany({
      where: { eventId, role: { notIn: ["admin", "assistant"] } },
      data: { role: "player" },
    });
    const shown: ShownSheet[] = [];
    for (const sheet of answer.publishSheets) {
      const one = await showSaved(tx, eventId, sheet.id);
      if (one) shown.push(one);
    }
    return shown;
  }), EVENT_BUSY_REFUSAL);
  if (moved === null) return { ok: false, error: ALREADY_PUBLISHED };
  if (!Array.isArray(moved)) return moved;

  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { name: true } });
  // In play order: the rule's list is, and a lookup by `id: { in }` has no order.
  const published = answer.publishSheets.filter((s) => moved.some((m) => m.id === s.id));
  for (const sheet of published) {
    const row = moved.find((m) => m.id === sheet.id)!;
    const next = row.out.sheet;
    if (!next) continue;
    // The groups after one that was taken off are numbered again, and a group's game stays with its people.
    if (row.out.settledFrom) await afterTeeSheetChange(eventId, null, { label: sheet.label, stageId: sheet.id }, { previous: row.out.settledFrom, next });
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
  // As the rounds stand now: a sheet may have been put out by this press, or by Tee times' own button a moment earlier, and one the
  // rule chose may have been left unsent because a player was entered since.
  const after = [...told.facts.rounds];
  for (const s of await prisma.stage.findMany({ where: { eventId, id: { in: answer.publishSheets.map((x) => x.id) } }, select: { id: true, teeSheet: true, teeSheetPublished: true } })) {
    const i = after.findIndex((r) => r.id === s.id);
    const teeSheetUnplaced = s.teeSheetPublished ? 0 : (await unplacedOnSheet(eventId, s.id, s.teeSheet)).length;
    after[i] = { ...after[i], teeSheetPublished: s.teeSheetPublished, teeSheetUnplaced };
  }
  await logAudit(
    eventId,
    "tournament-launched",
    `Published the tournament to players. Setup is locked; a committee correction opens one part of it.${
      published.length === 0 ? "" : labels.length > 0 ? ` Tee times published: ${labels.join(", ")}.` : " The tee times were published."
    }`,
  );
  return { ok: true, published: published.map((s) => s.label), said: [publishedSaid(published, after), ofThePrizes].filter(Boolean).join(" ") };
}

/** A sheet this press moved from hidden to shown, and what its first hole is read from. */
type ShownSheet = { id: string; holes: number | null; nine: string | null; out: SheetToShow };

/** How often a sheet another desk changes under the press is read and judged again, before it is left as it is saved. */
const SHOW_TRIES = 8;

/**
 * SHOW ONE SAVED SHEET. The sheet is read on this transaction, judged, and written only while the stored text is still the one judged.
 * The field it is judged by is read just before and is not held: a player who enters after that read is not asked about here, and is
 * named on Tee times as anybody is who enters once a sheet is out.
 *
 * Null where nothing was shown: there is no sheet waiting any more, somebody has no group, or other desks went on changing it. It
 * then stays as it is saved, and nobody is told.
 */
async function showSaved(tx: Prisma.TransactionClient, eventId: string, stageId: string): Promise<ShownSheet | null> {
  for (let i = 0; i < SHOW_TRIES; i += 1) {
    const now = await tx.stage.findFirst({
      where: { id: stageId, eventId, teeSheetPublished: false, NOT: { teeSheet: "" } },
      select: { teeSheet: true, holes: true, nine: true },
    });
    if (!now) return null;
    const out = storedSheetToShow(now.teeSheet, await mustHaveAGroup(eventId, stageId, tx), new Date().toISOString());
    if (!out.ok) return null;
    const one = await tx.stage.updateMany({
      where: { id: stageId, eventId, teeSheetPublished: false, teeSheet: now.teeSheet },
      data: { teeSheet: out.text, teeSheetPublished: true },
    });
    if (one.count === 1) return { id: stageId, holes: now.holes, nine: now.nine, out };
  }
  return null;
}

/** The first sheet Tee times' own Publish would refuse, in its words, said with its round; null where every one is fine. */
async function sheetRefusal(eventId: string, sheets: readonly { id: string; label: string }[]): Promise<string | null> {
  if (sheets.length === 0) return null;
  const rows = await prisma.stage.findMany({ where: { eventId, id: { in: sheets.map((s) => s.id) } }, select: { id: true, teeSheet: true } });
  for (const sheet of sheets) {
    const stored = parseTeeSheet(rows.find((r) => r.id === sheet.id)?.teeSheet ?? "");
    const said = stored
      ? ((await sheetCutRefusal(eventId, sheet.id, stored, "shown")) ?? groupSizeRefusal(stored, (await sheetFieldFor(eventId, sheet.id)).ids))
      : null;
    if (said) return sheet.label ? `${sheet.label}: ${said}` : said;
  }
  return null;
}
