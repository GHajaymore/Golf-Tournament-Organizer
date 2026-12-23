import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { formatDeadline } from "@/lib/deadline";
import { closingDayWithFirstDay } from "@/lib/domain/create-answers";
import { daysInWords, daysToKeep, roundMovesInWords, roundsWithTheEvent, type RoundMoves } from "@/lib/domain/event-days";
import { leagueOf } from "@/lib/domain/league-of";
import { isLaunched } from "@/lib/domain/lifecycle-state";
import { roundOrWeekLabel } from "@/lib/domain/round-label";
import { isPlayingRound } from "@/lib/stage-types";
import { todayForEvent } from "./club-clock";
import { formattingForEvent } from "./organization";
import { acrossRoundsRefusal } from "./round-change";
import { notifyRoundsMoved } from "./round-moved-notify";
import { roundsWithResultIn } from "./tournament-facts";

/** What an event keeps of its days, as a screen shows it back after a Save. */
export interface KeptDays {
  startOn: string;
  endOn: string;
  dates: string;
}

/**
 * KEEPING THE EVENT'S DAYS, the one way both Saves do it (`saveEvent`, `setTournamentDates`): the days read and refused in words
 * (`daysToKeep`), the sentence written from what is kept and in the club's own date order, never from the browser, and the rounds
 * taken with the event (`roundsWithTheEvent`). The caller writes `kept` with the rest of its save INSIDE `keep`, so the event and its
 * rounds move in one transaction: an event moved and its rounds left behind could not be put right by pressing again, because its days
 * were already the new ones. Then `tellRounds` tells the field, and answers what to say beside the press ("" for nothing).
 */
export async function eventDaysToSave(
  eventId: string,
  typed: { startOn: unknown; endOn: unknown },
): Promise<
  | { ok: false; error: string }
  | { ok: true; kept: KeptDays; keep: <T>(write: (db: Prisma.TransactionClient) => Promise<T>) => Promise<T>; tellRounds: () => Promise<string> }
> {
  const event = await prisma.event.findUniqueOrThrow({
    where: { id: eventId },
    select: {
      startOn: true, endOn: true, dates: true, status: true, playKind: true, leaguePoints: true, attendanceMode: true,
      regOpens: true, regDeadline: true, registrationOpen: true,
    },
  });
  const days = daysToKeep({ ...typed, launched: isLaunched(event.status), hadFirst: event.startOn !== "" });
  if (!days.ok) return days;
  const { locale } = await formattingForEvent(eventId);
  const kept: KeptDays = { startOn: days.startOn, endOn: days.endOn, dates: daysInWords(days.startOn, days.endOn, locale, event) };

  // An event made without a day (the old create) is given the day its entries close with its first one, in the club's own day.
  const closes = closingDayWithFirstDay({ ...event, launched: isLaunched(event.status) }, kept.startOn, await todayForEvent(eventId));

  const nothing: RoundMoves = { moves: [], left: [] };
  const planned = async (): Promise<RoundMoves> => {
    if (!event.startOn || (kept.startOn === event.startOn && kept.endOn === (event.endOn || event.startOn))) return nothing;
    // A completed event's rounds are its record: none moves, and no day of theirs can be changed, so nothing is offered either.
    if (await acrossRoundsRefusal(eventId, { kind: "day" })) return nothing;
    const stages = await prisma.stage.findMany({
      where: { eventId },
      orderBy: { position: "asc" },
      select: { id: true, type: true, playedOn: true, deadline: true, closedAt: true },
    });
    // Asked of the rounds there ARE: a card outlives the round it was entered for, and a round removed must not hold the others.
    const results = await roundsWithResultIn(eventId);
    const played = stages.some((s) => s.closedAt !== null || results.has(s.id));
    const league = leagueOf(event);
    return roundsWithTheEvent(
      event,
      kept,
      stages
        .filter((s) => isPlayingRound(s.type))
        .map((s) => ({ id: s.id, label: roundOrWeekLabel(stages, s.id, league), playedOn: s.playedOn ?? "", deadline: s.deadline ?? "" })),
      // A league's weeks each have their own day, and their own day for sign-up to close: the season's dates never move them.
      !played && !league,
    );
  };

  // What really moved, known once `keep` has committed.
  let done = nothing;
  let closingKept = false;
  const keep = async <T>(write: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> => {
    const plan = await planned();
    const { value, moved, closing } = await prisma.$transaction(async (tx) => {
      const value = await write(tx);
      // Only where the organizer has still set none, opened none and kept the opening day it was worked from: what they did in
      // another tab in the meantime stands.
      const closed = closes
        ? await tx.event.updateMany({ where: { id: eventId, regOpens: event.regOpens, regDeadline: "", registrationOpen: false }, data: { regDeadline: closes } })
        : { count: 0 };
      const moved: RoundMoves["moves"] = [];
      for (const m of plan.moves) {
        // Only a round still on the day it was read on: one moved in another tab in the meantime keeps the day it was given there.
        const changed = await tx.stage.updateMany({ where: { id: m.id, eventId, playedOn: m.from }, data: { playedOn: m.to, deadline: m.deadline } });
        if (changed.count === 1) moved.push(m);
      }
      return { value, moved, closing: closed.count === 1 };
    }, { maxWait: 5_000, timeout: 15_000 });
    done = { moves: moved, left: plan.left };
    closingKept = closing;
    return value;
  };
  // Told as a round moved on its own is (`setStagePlayedOn`): once launched, every entry a push can reach, ONE notice. Never throws.
  const tellRounds = async (): Promise<string> => {
    const unreached = done.moves.length > 0 ? await notifyRoundsMoved(eventId, done.moves.map((m) => ({ stageId: m.id, before: m.from, after: m.to }))) : "";
    const closing = closingKept ? `Entries close ${formatDeadline(closes, locale)}. Change it on Entries.` : "";
    return [roundMovesInWords(done, locale), closing, unreached].filter(Boolean).join(" ");
  };
  return { ok: true, kept, keep, tellRounds };
}
