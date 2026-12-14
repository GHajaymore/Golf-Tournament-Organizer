import "server-only";
import { cache } from "react";
import type { Course, Prisma } from "@prisma/client";
import { prisma } from "../db";
import { playedOnBy } from "./courses";

/**
 * THE ROWS THE MONEY IS WORKED OUT FROM, READ ONCE A DRAW.
 *
 * The settle-up, each round's line, a player's stake and the contests each asked the database for the same pots, games,
 * contests and players, several times over on one screen (115 reads for two friends and one Nassau). They ask here, for
 * the WHOLE tournament, and take their round, their group or their stake out of it in memory. This file holds rows and no
 * rule: who is in a pot is `potMembership`, what it pays is `gameNets`, when it may be said is `money-layout.ts`.
 *
 * ONE TOURNAMENT, ALWAYS. Every query names the event, so no reader can be handed another club's. One of them was: a
 * contest for the whole tournament is on no round (`stageId` is ""), and was asked for by its round alone.
 *
 * REMEMBERED FOR ONE DRAW ONLY (React's `cache`, which keeps nothing outside one). A server action and the draw that
 * follows it read the rows as they then are. NEVER ask for these inside a transaction: they read on the shared client
 * (`a-transaction-reads-for-itself.test.ts`). Everything here is shared by whoever asks, so it is `readonly`.
 */

/** A pot's rows as they are stored, and none of them anybody's to change. */
type Shared<Row extends { entrants: readonly unknown[] }> = Readonly<Omit<Row, "entrants">> & {
  readonly entrants: readonly Readonly<Row["entrants"][number]>[];
};

/**
 * A skins pot WITH ITS GROUP (`groupKey`, "" for the field's). Read without it, every group's pot resolved to the
 * field's and a fourball's money was lost (the audit of 25 Aug 2026, four times over).
 */
export type BookPot = Shared<
  Prisma.SkinsPotGetPayload<{
    select: {
      id: true;
      stageId: true;
      net: true;
      scope: true;
      groupKey: true;
      buyInCents: true;
      entrants: { select: { playerId: true; confirmed: true } };
    };
  }>
>;
export type BookGame = Shared<Prisma.SideGameGetPayload<{ include: { entrants: true } }>>;
export type BookContest = Shared<Prisma.ContestGetPayload<{ include: { entrants: true } }>>;

/** The tournament's own row, as far as its money asks, and its rounds in play order. */
export interface RoundsOfEvent {
  readonly event: {
    readonly status: string;
    readonly completedAt: Date | null;
    readonly shape: string;
    readonly expenseEntry: string;
  } | null;
  readonly stages: ReadonlyArray<{
    readonly id: string;
    readonly position: number;
    readonly type: string;
    readonly teeSheet: string;
    readonly holes: number;
    readonly closedAt: Date | null;
  }>;
}

export interface MoneyBook extends RoundsOfEvent {
  /** Everybody with a row, whatever their status: a stake taken outlives its player's place in the field. */
  readonly players: ReadonlyArray<{ readonly id: string; readonly status: string }>;
  /** In the order they were made, as are the games and the contests. */
  readonly pots: readonly BookPot[];
  readonly sideGames: readonly BookGame[];
  readonly contests: readonly BookContest[];
}

/** Apart from the book, for a reader that asks only whether a round is over: an action that asks it reads two rows' worth, not the pots. */
export const roundsOfEvent: (eventId: string) => Promise<RoundsOfEvent> = cache(async (eventId: string) => {
  const [event, stages] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { status: true, completedAt: true, shape: true, expenseEntry: true } }),
    prisma.stage.findMany({
      where: { eventId },
      orderBy: { position: "asc" },
      select: { id: true, position: true, type: true, teeSheet: true, holes: true, closedAt: true },
    }),
  ]);
  return { event, stages };
});

export const moneyBookOf: (eventId: string) => Promise<MoneyBook> = cache(async (eventId: string) => {
  const [rounds, players, pots, sideGames, contests] = await Promise.all([
    roundsOfEvent(eventId),
    prisma.player.findMany({ where: { eventId }, select: { id: true, status: true } }),
    prisma.skinsPot.findMany({
      where: { eventId },
      orderBy: [{ createdAt: "asc" }],
      select: {
        id: true,
        stageId: true,
        net: true,
        scope: true,
        groupKey: true,
        buyInCents: true,
        entrants: { select: { playerId: true, confirmed: true } },
      },
    }),
    prisma.sideGame.findMany({ where: { eventId }, orderBy: [{ createdAt: "asc" }], include: { entrants: true } }),
    prisma.contest.findMany({ where: { eventId }, orderBy: [{ createdAt: "asc" }], include: { entrants: true } }),
  ]);
  return { ...rounds, players, pots, sideGames, contests };
});

/** Who is on each side of the tournament, by the side's id. Apart from the book: only a bet on a match asks it. */
export const sidesOfEvent: (eventId: string) => Promise<ReadonlyMap<string, readonly string[]>> = cache(async (eventId: string) => {
  const teams = await prisma.team.findMany({
    where: { eventId, members: { some: {} } },
    select: { id: true, members: { select: { playerId: true } } },
  });
  return new Map(teams.map((t) => [t.id, t.members.map((m) => m.playerId)]));
});

/** Every course the tournament may be played on, by id. Apart from the book: only a round with a side game asks it. */
export const venuesOfEvent: (eventId: string) => Promise<ReadonlyMap<string, Course>> = cache(async (eventId: string) => {
  const venues = await prisma.course.findMany({ where: { ...playedOnBy(eventId) } });
  return new Map(venues.map((c) => [c.id, c]));
});
