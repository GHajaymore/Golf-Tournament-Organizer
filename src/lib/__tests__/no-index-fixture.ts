import type { Prisma, PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * AN INVENTED CLUB WHOSE COURSE HAS PARS AND NO STROKE INDEX, for the audit tests of the golf ruling of 24 Dec 2026 (fifteenth sheet,
 * part A; Test Engineer). Tests only. Every row hangs off a club and events named with the caller's `zz-` tag, every address is
 * `@example.invalid`, and `scrub` takes them all away.
 *
 * `pars` is the card an import stores when its source listed no index: eighteen noughts. `whole` is the same course with its index in,
 * which is each group's control. `none` is a course by name only, with no card. Cards are written straight to the rows, as the save leaves them: the save itself is refused there.
 */
export const PARS = [4, 5, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
/** The index of the three Stableford cards (thirteenth sheet): the 14th is the hardest hole. */
export const POINTS_INDEX = [6, 10, 12, 16, 14, 2, 18, 4, 8, 3, 9, 17, 7, 1, 13, 11, 15, 5];
/** The index of the money cases: 1, 2 and 3 are on holes 16, 17 and 18, odd numbers and even ones mixed over the rest. */
export const MONEY_INDEX = [4, 10, 6, 14, 8, 12, 18, 16, 9, 5, 11, 7, 13, 15, 17, 1, 2, 3];
export const J = (n: readonly unknown[]) => JSON.stringify(n);

export type Holds = "whole" | "pars" | "none";
export type RoundData = Partial<Prisma.StageUncheckedCreateInput>;
export const STABLEFORD: RoundData = { type: "Stroke Play Round", format: "Stableford", scoringBasis: "net", handicapAllowance: 100 };
export const NET_MEDAL: RoundData = { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", handicapAllowance: 100 };
export const GROSS_MEDAL: RoundData = { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", handicapAllowance: 100 };

export interface Session {
  email: string;
  name: string;
  eventId: string;
  role: string;
  viewRole: string;
}

export interface Day {
  eventId: string;
  eventName: string;
  /** The tournament's own course, the one whose card is short. */
  courseId: string;
  courseName: string;
  /** Its rounds, in order. */
  rounds: string[];
}

export function noIndexClub(prisma: PrismaClient, tag: string) {
  const run = randomBytes(4).toString("hex");
  const secretary = `${tag}-sec-${run}@example.invalid`;
  let organizationId = "";
  let made = 0;

  const scrub = async () => {
    const clubs = await prisma.organization.findMany({ where: { name: { startsWith: tag } }, select: { id: true } });
    const of = { organizationId: { in: clubs.map((c) => c.id) } };
    await prisma.event.deleteMany({ where: of });
    await prisma.member.deleteMany({ where: of });
    await prisma.course.deleteMany({ where: of });
    await prisma.organization.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
  };

  const open = async () => {
    await scrub();
    organizationId = (await prisma.organization.create({ data: { name: `${tag} club ${run}`, kind: "club" }, select: { id: true } })).id;
    const user = await prisma.user.create({ data: { email: secretary, name: `${tag} secretary`, password: "x", emailVerifiedAt: new Date() }, select: { id: true } });
    await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role: "owner" } });
  };

  const course = async (holds: Holds, index: readonly number[]) => {
    made += 1;
    const name = `${tag} links ${made} ${run}`;
    const card = {
      whole: { pars: J(PARS), strokeIndex: J(index), source: "entered" },
      pars: { pars: J(PARS), strokeIndex: J(new Array<number>(18).fill(0)), source: "imported" },
      none: { pars: "", strokeIndex: "", source: "entered" },
    }[holds];
    const { id } = await prisma.course.create({ data: { organizationId, name, city: "", yards: "[]", ...card }, select: { id: true } });
    return { id, name };
  };

  /** A tournament at a course of its own, and its secretary, who keeps the club's courses, looking at it. */
  const day = async (
    holds: Holds,
    rounds: readonly RoundData[],
    over: { index?: readonly number[]; event?: Partial<Prisma.EventUncheckedCreateInput> } = {},
  ): Promise<{ day: Day; session: Session }> => {
    const at = await course(holds, over.index ?? POINTS_INDEX);
    const eventName = `${tag} day ${made} ${run}`;
    const { id: eventId } = await prisma.event.create({
      data: {
        organizationId, name: eventName, status: "live", shape: "single", format: "stroke", formationRule: "balanced", moneyMode: "split", dates: "",
        course: at.name, city: "", address: "", regDeadline: "", capacity: 40, shareToken: randomBytes(10).toString("hex"), courseId: at.id, teePolicy: "own",
        ...over.event,
      },
      select: { id: true },
    });
    await prisma.eventCourse.create({ data: { eventId, courseId: at.id } });
    const ids: string[] = [];
    for (const [position, round] of rounds.entries()) {
      const data = { type: "Stroke Play Round", holes: 18, playedOn: `2031-05-0${position + 3}`, nine: "full", lineupPublished: true, ...round };
      ids.push((await prisma.stage.create({ data: { eventId, position, ...data }, select: { id: true } })).id);
      if (round.courseId) await prisma.eventCourse.create({ data: { eventId, courseId: round.courseId } });
    }
    await prisma.account.create({ data: { eventId, email: secretary, name: `${tag} secretary`, role: "admin" } });
    return {
      day: { eventId, eventName, courseId: at.id, courseName: at.name, rounds: ids },
      session: { email: secretary, name: `${tag} secretary`, eventId, role: "admin", viewRole: "admin" },
    };
  };

  /** Somebody in the field, on the club's roster too, so that a season can place them. */
  const golfer = async (eventId: string, name: string, handicap: number): Promise<string> => {
    made += 1;
    const email = `${tag}-${name}-${made}-${run}@example.invalid`.toLowerCase();
    const who = { name: `${tag} ${name}`, email, handicap };
    const { id: memberId } = await prisma.member.create({ data: { organizationId, ...who }, select: { id: true } });
    const seed = (await prisma.player.count({ where: { eventId } })) + 1;
    return (await prisma.player.create({ data: { eventId, memberId, seed, status: "confirmed", ...who }, select: { id: true } })).id;
  };

  /** A card returned and approved, unless a case says otherwise. */
  const card = (eventId: string, stageId: string, playerId: string, strokes: readonly (number | null)[], status = "approved") =>
    prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: J(strokes), status } });

  const close = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });

  /** A skins pot with everybody named in it, and their stakes taken. */
  const skins = async (
    eventId: string,
    stageId: string,
    net: boolean,
    scope: "full" | "front" | "back",
    buyInCents: number,
    who: readonly string[],
    groupKey = "",
  ): Promise<string> =>
    (
      await prisma.skinsPot.create({
        data: { eventId, stageId, net, scope, buyInCents, groupKey, entrants: { create: who.map((playerId) => ({ playerId, confirmed: true })) } },
        select: { id: true },
      })
    ).id;

  /** The tournament as it was completed on a day of the past, or with no day kept (null): long before any corrected rule. */
  const completedOn = (eventId: string, completedAt: Date | null) =>
    prisma.event.update({ where: { id: eventId }, data: { status: "completed", completedAt } });

  return { scrub, open, course, day, golfer, card, close, skins, completedOn };
}

/** The words over a board that waits, live, and the same without "yet" once the tournament is over (fifteenth sheet, 1). */
export const boardWords = (round: string, course: string, what: "points" | "net scores", over: boolean): string =>
  `${round}'s ${what} can't be worked out${over ? "" : " yet"}: ${course} has no stroke index on its card. The scores entered are kept.`;
