import type { PrismaClient } from "@prisma/client";
import { createSession, setActiveEvent } from "@/lib/auth";
import { moneyClub, type MoneyEvent } from "./money-fixture";
import { STAKE, type Names } from "./who-was-shown-as-in";

/**
 * TWO DESKS TAKING STAKES FOR ONE POT, ON REAL ROWS (row 58, slot 13b): the three doors a tick is sent to, a throwaway club with its
 * secretary signed in, and what another desk leaves in the rows. For `a-tick-in-a-pot-changes-only-who-was-ticked` and its controls;
 * the ruling and the shape of a press are in `who-was-shown-as-in.ts`.
 */
// ── The three doors, on real rows ───────────────────────────────────────────────────────────────────────────────────────────

export interface Answer {
  ok: boolean;
  error?: string;
  lock?: { scope: string; by: string };
}
type Door = (...args: unknown[]) => Promise<Answer>;
export interface Pot {
  id: string;
  eventId: string;
  stageId: string;
  groupKey: string;
}
export interface PotDoor {
  name: string;
  /** The action its save writes on the tournament's record. */
  recordedAs: string;
  /** A fourball's own pot, or one between friends: a contest is only ever the field's. */
  hasGroups: boolean;
  /** A pot of this kind at $10 a head, holding exactly these people, all of them paid. */
  open: (e: MoneyEvent, stageId: string, holds: Names, groupKey?: string) => Promise<Pot>;
  /** A press at the door with these names, and whatever rides after them (`showed(...)`, or nothing). */
  press: (pot: Pot, send: Names, ...trailing: unknown[]) => Promise<Answer>;
  /** What another desk's tick, untick or a player's own ask leaves in the club's rows. */
  comesIn: (pot: Pot, playerId: string) => Promise<unknown>;
  goesOut: (pot: Pot, playerId: string) => Promise<unknown>;
  asks: (pot: Pot, playerId: string) => Promise<unknown>;
  /** Every row of the pot, so a name in twice, or only asked, is seen. */
  rows: (pot: Pot) => Promise<{ playerId: string; confirmed: boolean }[]>;
}

export function potDoors(prisma: PrismaClient, doors: { setSideGameEntrants: unknown; setSkinsEntrants: unknown; setContestEntrants: unknown }): PotDoor[] {
  const paid = (holds: Names) => ({ create: holds.map((playerId) => ({ playerId, confirmed: true })) });
  const row = { playerId: true, confirmed: true } as const;
  return [
    {
      name: "a side game (`setSideGameEntrants`)",
      recordedAs: "sidegame.entrants",
      hasGroups: true,
      open: async (e, stageId, holds, groupKey = "") => {
        const { id } = await prisma.sideGame.create({
          data: { eventId: e.eventId, stageId, kind: "birdies", groupKey, buyInCents: STAKE, entryMode: "opt-in", entrants: paid(holds) },
          select: { id: true },
        });
        return { id, eventId: e.eventId, stageId, groupKey };
      },
      press: (pot, send, ...trailing) => (doors.setSideGameEntrants as Door)(pot.id, [...send], ...trailing),
      comesIn: (pot, playerId) => prisma.sideGameEntry.create({ data: { sideGameId: pot.id, playerId, confirmed: true } }),
      goesOut: (pot, playerId) => prisma.sideGameEntry.deleteMany({ where: { sideGameId: pot.id, playerId } }),
      asks: (pot, playerId) => prisma.sideGameEntry.create({ data: { sideGameId: pot.id, playerId, confirmed: false } }),
      rows: (pot) => prisma.sideGameEntry.findMany({ where: { sideGameId: pot.id, excluded: false }, select: row }),
    },
    {
      name: "the skins (`setSkinsEntrants`)",
      recordedAs: "skins.entrants",
      hasGroups: true,
      open: async (e, stageId, holds, groupKey = "") => {
        const { id } = await prisma.skinsPot.create({
          data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey, buyInCents: STAKE, entrants: paid(holds) },
          select: { id: true },
        });
        return { id, eventId: e.eventId, stageId, groupKey };
      },
      press: (pot, send, ...trailing) => (doors.setSkinsEntrants as Door)(pot.stageId, false, "full", [...send], pot.groupKey, ...trailing),
      comesIn: (pot, playerId) => prisma.skinsEntry.create({ data: { potId: pot.id, playerId, confirmed: true } }),
      goesOut: (pot, playerId) => prisma.skinsEntry.deleteMany({ where: { potId: pot.id, playerId } }),
      asks: (pot, playerId) => prisma.skinsEntry.create({ data: { potId: pot.id, playerId, confirmed: false } }),
      rows: (pot) => prisma.skinsEntry.findMany({ where: { potId: pot.id }, select: row }),
    },
    {
      name: "a contest (`setContestEntrants`)",
      recordedAs: "contest.entrants",
      hasGroups: false,
      open: async (e, stageId, holds) => {
        const { id } = await prisma.contest.create({
          data: { eventId: e.eventId, stageId, kind: "closest-pin", name: "zz nearest the pin", hole: 7, buyInCents: STAKE, entryMode: "opt-in", entrants: paid(holds) },
          select: { id: true },
        });
        return { id, eventId: e.eventId, stageId, groupKey: "" };
      },
      press: (pot, send, ...trailing) => (doors.setContestEntrants as Door)(pot.id, [...send], ...trailing),
      comesIn: (pot, playerId) => prisma.contestEntry.create({ data: { contestId: pot.id, playerId, confirmed: true } }),
      goesOut: (pot, playerId) => prisma.contestEntry.deleteMany({ where: { contestId: pot.id, playerId } }),
      asks: (pot, playerId) => prisma.contestEntry.create({ data: { contestId: pot.id, playerId, confirmed: false } }),
      rows: (pot) => prisma.contestEntry.findMany({ where: { contestId: pot.id, excluded: false }, select: row }),
    },
  ];
}

/** The day at the club: a round, and Perpetua, Ambrose and Lettice beside the four the money fixture enters. */
export interface Day {
  e: MoneyEvent;
  stageId: string;
  Perpetua: string;
  Ambrose: string;
  Lettice: string;
  /** Who is IN (paid), by name, in order; a name in twice is there twice, and somebody who is none of the three is "somebody else". */
  whoIsIn: (door: PotDoor, pot: Pot) => Promise<string[]>;
}

/** One throwaway club per test file, found and dropped by its mark (`moneyClub`), with its secretary's sign-in. `forget` empties the cookies. */
export function twoDesks(prisma: PrismaClient, mark: string, forget: () => void) {
  const club = moneyClub(prisma, mark);
  const secretary = `${mark}.secretary@example.invalid`;
  const users = () => prisma.user.deleteMany({ where: { email: { startsWith: mark } } });
  const signIn = async (e: MoneyEvent, email: string, role: "admin" | "player") => {
    const user = await prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, name: `${mark} ${role}`, password: "x:unusable", emailVerifiedAt: new Date() },
      select: { id: true },
    });
    await prisma.account.create({ data: { eventId: e.eventId, email, name: `${mark} ${role}`, role } });
    forget();
    await createSession(user.id);
    await setActiveEvent(e.eventId);
  };
  return {
    open: async () => {
      await club.open();
      await users();
    },
    scrub: async () => {
      await club.scrub();
      await users();
    },
    event: club.event,
    /** The secretary signed in on a new event with one round, and the three in its field. */
    day: async (stage: Parameters<MoneyEvent["stage"]>[0] = {}, event: Parameters<typeof club.event>[0] = {}): Promise<Day> => {
      const e = await club.event(event);
      const stageId = await e.stage(stage);
      const who = {
        Perpetua: await e.player("Perpetua", { seed: 5 }),
        Ambrose: await e.player("Ambrose", { seed: 6 }),
        Lettice: await e.player("Lettice", { seed: 7 }),
      };
      await signIn(e, secretary, "admin");
      const named = (id: string) => Object.entries(who).find(([, theirs]) => theirs === id)?.[0] ?? "somebody else";
      return {
        e, stageId, ...who,
        whoIsIn: async (door, pot) => (await door.rows(pot)).filter((r) => r.confirmed).map((r) => named(r.playerId)).sort(),
      };
    },
    /** The next press comes from this player's own phone. */
    asPlayer: (e: MoneyEvent, w: "Perpetua" | "Ambrose" | "Lettice") => signIn(e, e.email(w), "player"),
  };
}

/** A round's tee sheet of one fourball, as the draw stores it. */
export const groupOne = (playerIds: Names) =>
  JSON.stringify({ savedAt: "", startType: "tee", groups: [{ name: "Group 1", startHole: 1, time: "8:00 AM", playerIds }] });
