import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { drawWordsForTheRecord, parseBracketDraw, sameSetting, settingInUse, walkoverWords, type DrawSetting } from "@/lib/domain/bracket";
import { parseFlightPlan } from "@/lib/domain/bracket-flights";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { flightsStayRecord, flightsStayWords, WHO_GOES_THROUGH_REFUSAL, whoGoesThroughRecord } from "@/lib/domain/who-goes-through";
import { isStraightKnockout } from "@/lib/stage-types";
import { drawHeldUnderLock, keepPublishedDraw, walkoversDue, whatTheDrawAnswered } from "./knockout-result";
import { loadEventStateUncached } from "./tournament";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "./round-cards";
import { refuseIfCompleted } from "./tournament-status";

/** The columns a press writes, whole and within their bounds already. */
export interface WhoGoesThrough {
  qualifyMode?: "overall" | "perFlight";
  qualifyOverall?: number;
  qualifyPerGroup?: number;
}

interface Refused {
  ok: false;
  error: string;
  lock?: ScopeLock;
}

/**
 * What this press changes of the setting IN USE, as it would be stored, or null where it changes nothing: the same number sent
 * again, 4.2 where 4 is stored, the number of the kind that is not chosen. A straight knockout uses neither: everybody is in it.
 */
async function changeOfWhoGoesThrough(eventId: string, sent: WhoGoesThrough, db: Prisma.TransactionClient): Promise<{ now: DrawSetting; was: DrawSetting } | null> {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { qualifyMode: true, qualifyOverall: true, qualifyPerGroup: true } });
  const stages = await db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { type: true } });
  if (!event) return null;
  const was = settingInUse(event);
  const now = settingInUse({ ...event, ...sent });
  const asItIs = sameSetting(was, now) || isStraightKnockout(stages);
  return asItIs ? null : { now, was };
}

/**
 * MAY WHO GOES THROUGH BE CHANGED (ruling, 20 Dec 2026), asked in this order and before the committee correction, which would
 * otherwise be opened for a press that is refused all the same: a press that changes nothing is never refused here; a completed
 * tournament answers in its own words; then one tie with a result, in any flight, refuses it. Nothing is forecast: Top 8 to Top 9
 * of a field of eight is a change like any other.
 *
 * A tie a player has REPORTED is played as well (Q3, 22 Dec 2026), and refuses it in words of its own (D1, 23 Dec 2026): who goes
 * through was not changed, and the report is turned down first (`reportsHoldWords`).
 */
export async function refuseWhoGoesThrough(eventId: string, sent: WhoGoesThrough, db: Prisma.TransactionClient): Promise<Refused | null> {
  const change = await changeOfWhoGoesThrough(eventId, sent, db);
  if (!change) return null;
  const completed = await refuseIfCompleted(eventId, "rounds", "change who qualifies", db);
  if (completed) return completed;
  const held = await drawHeldUnderLock(db, eventId, "number", WHO_GOES_THROUGH_REFUSAL);
  return held ? { ok: false, error: held } : null;
}

/**
 * WRITE WHO GOES THROUGH, AND DRAW AGAIN, AS ONE. The number, the draw and the record's line are one transaction holding the
 * tournament's row, so of two presses landing together the second is asked of what the first one left. A tie's first result, or a
 * report of one, landing at that moment is seen here and refuses it, or waits for this and is judged on the draw it leaves: they
 * take the same lock (`tieWriteUnderLock`, `fileTieReportUnderLock`).
 *
 * Answers what the Organizer is told, "" where nothing anybody holds has moved. The record has the number whenever a draw or a
 * division is out to the players (`knockout.arrangement`), with what was said less its instruction; before that, nothing.
 */
export async function saveWhoGoesThrough(
  eventId: string,
  sent: WhoGoesThrough,
  by: { actor: string; flightsOn: "teeTimes" | "bracket" },
): Promise<{ ok: true; said: string } | Refused> {
  return refusedIfBusy(
    () =>
      prisma.$transaction(
        async (tx) => {
          await lockEventFirst(tx, eventId);
          const refused = await refuseWhoGoesThrough(eventId, sent, tx);
          if (refused) return refused;
          const change = await changeOfWhoGoesThrough(eventId, sent, tx);
          const stored = await tx.event.update({ where: { id: eventId }, data: sent, select: { bracketMode: true, bracketDraw: true } });
          if (!change) return { ok: true as const, said: "" };
          const told = await tellTheDraw(eventId, stored, tx);
          // Why the draw holds fewer than the number just set, as the Bracket says it (`drawIsShort`): the card's sentence cut or no
          // cut, the number's line where players were cut (rulings of 20 and 24 Dec 2026).
          const state = await loadEventStateUncached(eventId, undefined, tx);
          const short = state?.drawIsShort ?? [];
          if (!told) return { ok: true as const, said: short.join(" ") };
          let words: { said: string[]; record: string[] };
          if (told === "flights") {
            // The card's own two sentences go first, and `short` is not said: "stays as it is until the stroke index is added" is not true
            // of flights, which the index does not move (ruling of 25 Dec 2026, 7a).
            const cardWaits = state?.drawWaitsForItsCard ?? null;
            words = { said: [flightsStayWords(by.flightsOn, cardWaits), ...(cardWaits ? [] : short)], record: [flightsStayRecord(cardWaits)] };
          } else {
            // Kept because nobody can be ranked off a card with no stroke index: the card's sentence, here and on the record, in place of
            // "Fewer than two players hold a qualifying place", which sent her to wait for scores that are in. The draw stands, so
            // whoever has a walkover in it is still told of here, after it (rulings of 25 Dec 2026).
            const cardIsWhy = told.kept && !!state?.drawWaitsForItsCard;
            const walkovers = cardIsWhy && state ? walkoverWords(walkoversDue(state)) : [];
            words = { said: [cardIsWhy ? "" : told.said, ...short].concat(walkovers), record: [cardIsWhy ? short.join(" ") : told.record, ...walkovers] };
          }
          const detail = [whoGoesThroughRecord(change.now, change.was), ...words.record].filter(Boolean).join(" ");
          await tx.auditLog.create({ data: { eventId, matchId: null, actor: by.actor, action: "knockout.arrangement", detail } });
          return { ok: true as const, said: words.said.filter(Boolean).join(" ") };
        },
        { maxWait: 5_000, timeout: 15_000 },
      ),
    EVENT_BUSY_REFUSAL,
  );
}

/**
 * The draw asked of the new number: what is said and what is recorded, or null where nothing is out to the players yet. `kept`: fewer
 * than two hold a qualifying place, so there was nobody to draw it again from. "flights": divided already, so they stay.
 */
async function tellTheDraw(
  eventId: string,
  stored: { bracketMode: string; bracketDraw: string },
  tx: Prisma.TransactionClient,
): Promise<{ said: string; record: string; kept: boolean } | "flights" | null> {
  if (stored.bracketMode === "flights") {
    const divided = parseFlightPlan(stored.bracketDraw);
    return divided ? "flights" : null;
  }
  const asked = await keepPublishedDraw(tx, eventId, { again: true, newSetting: true });
  if (asked === "unasked") return null;
  if (asked === "stands") return { said: "", record: "", kept: false };
  const said = await whatTheDrawAnswered(tx, eventId, asked, parseBracketDraw(stored.bracketDraw), true);
  return { said, record: drawWordsForTheRecord(said, "arrangement"), kept: asked === "kept" };
}
