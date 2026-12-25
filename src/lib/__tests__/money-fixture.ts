import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * AN INVENTED CLUB WITH MONEY ON ITS GOLF, for the audit tests of the money (12 Dec 2026). Four invented players, level
 * par 4s off the 1st tee of a plain card, everybody scratch unless a test says otherwise, so a figure is worked from the
 * cards by hand in the test itself. Every row hangs off a club and events named with the caller's `zz-` tag; `scrub`
 * takes them all away.
 */
export const WHO = ["Ann", "Bea", "Cat", "Dot"] as const;
export type Who = (typeof WHO)[number];
/** Holes 1 to 18: A, B, H, or "." for one nobody has played. */
export const holesOf = (s: string) => JSON.stringify([...s].map((c) => (c === "." ? null : c)));
export const LEVEL: (number | null)[] = new Array(18).fill(4);

export function moneyClub(prisma: PrismaClient, tag: string) {
  let organizationId = "";
  let courseId = "";
  let made = 0;

  const scrub = async () => {
    await prisma.event.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.course.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: tag } } });
  };
  const open = async () => {
    await scrub();
    organizationId = (await prisma.organization.create({ data: { name: `${tag} club`, kind: "club" }, select: { id: true } })).id;
    courseId = (
      await prisma.course.create({
        data: {
          organizationId, name: `${tag} course`, city: "",
          pars: JSON.stringify(new Array(18).fill(4)),
          yards: JSON.stringify(new Array(18).fill(400)),
          strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        },
        select: { id: true },
      })
    ).id;
  };

  const event = async (data: Partial<Prisma.EventUncheckedCreateInput> = {}) => {
    const n = ++made;
    const { id: eventId } = await prisma.event.create({
      data: {
        organizationId, name: `${tag} ${n}`, status: "live", shape: "single", moneyMode: "split",
        dates: "", course: `${tag} course`, city: "", address: "", regDeadline: "",
        shareToken: `${tag}-${process.pid}-${n}`.slice(0, 60), courseId, ...data,
      },
      select: { id: true },
    });
    await prisma.eventCourse.create({ data: { eventId, courseId } });
    const { id: groupId } = await prisma.group.create({ data: { eventId, name: "A", position: 0 }, select: { id: true } });
    const email = (w: string) => `${tag}.${n}.${w}@example.invalid`.toLowerCase();
    const player = async (w: string, over: Partial<Prisma.PlayerUncheckedCreateInput> = {}) =>
      (
        await prisma.player.create({
          data: { eventId, groupId, name: `${tag} ${w}`, email: email(w), seed: 1, status: "confirmed", handicap: 0, ...over },
          select: { id: true },
        })
      ).id;
    const id = {} as Record<Who, string>;
    for (const [i, w] of WHO.entries()) id[w] = await player(w, { seed: i + 1 });

    let position = 0;
    const stage = async (data: Partial<Prisma.StageUncheckedCreateInput> = {}) =>
      (
        await prisma.stage.create({
          data: { eventId, position: position++, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", handicapAllowance: 100, courseId, ...data },
          select: { id: true },
        })
      ).id;
    return {
      eventId,
      groupId,
      organizationId,
      id,
      email,
      player,
      stage,
      /** A round of singles, each `[a, b, holes, who conceded]`; `off` sends every group from that hole. */
      singles: async (matches: Array<[Who, Who, string, Who?]>, o: Partial<Prisma.StageUncheckedCreateInput> & { off?: number } = {}) => {
        const { off, ...rest } = o;
        const groups = matches.map(([a, b], i) => ({ name: `Group ${i + 1}`, time: `08:${i}0`, startHole: off ?? 1, playerIds: [id[a], id[b]] }));
        const stageId = await stage({ type: "Round Robin", format: "Match Play", ...(off ? { teeSheet: JSON.stringify({ groups }) } : {}), ...rest });
        const matchIds: string[] = [];
        for (const [a, b, holes, conceded] of matches) {
          matchIds.push(
            (
              await prisma.match.create({
                data: { eventId, stageId, groupId, round: 1, playerAId: id[a], playerBId: id[b], holes: holesOf(holes), forfeitedBy: conceded ? id[conceded] : "" },
                select: { id: true },
              })
            ).id,
          );
        }
        return { stageId, matchIds };
      },
      /** A round's sides, in the order given: Ann and Bea against Cat and Dot unless told otherwise. Their ids. */
      sides: async (stageId: string, pairs: readonly (readonly string[])[] = [[id.Ann, id.Bea], [id.Cat, id.Dot]]) => {
        const teams: string[] = [];
        for (const [t, members] of pairs.entries()) {
          teams.push(
            (
              await prisma.team.create({
                data: {
                  eventId, stageId, name: `${tag} side ${t + 1}`, seed: t + 1,
                  members: { create: members.map((playerId, position) => ({ playerId, position })) },
                },
                select: { id: true },
              })
            ).id,
          );
        }
        return teams;
      },
      /** One ball of a side's card, as score entry files a four-ball, a best ball and a shamble (`playerId` "" for one ball a side). */
      ball: (stageId: string, teamId: string, playerId: string, strokes: readonly (number | null)[], data: Partial<Prisma.TeamScorecardUncheckedCreateInput> = {}) =>
        prisma.teamScorecard.create({ data: { eventId, stageId, teamId, playerId, strokes: JSON.stringify(strokes), ...data } }),
      /** A match between two sides: the player columns stay empty, as the draw leaves them. */
      sideMatch: async (stageId: string, teamAId: string, teamBId: string, holes: string) =>
        (
          await prisma.match.create({
            data: { eventId, stageId, groupId, round: 1, playerAId: "", playerBId: "", teamAId, teamBId, holes: holesOf(holes) },
            select: { id: true },
          })
        ).id,
      card: (stageId: string, playerId: string, strokes: readonly (number | null)[], data: Partial<Prisma.ScorecardUncheckedCreateInput> = {}) =>
        prisma.scorecard.create({ data: { eventId, stageId, playerId, strokes: JSON.stringify(strokes), ...data } }),
      game: async (stageId: string, kind: string, data: Partial<Prisma.SideGameUncheckedCreateInput> = {}) =>
        (await prisma.sideGame.create({ data: { eventId, stageId, kind, buyInCents: 1000, entryMode: "opt-out", ...data }, select: { id: true } })).id,
    };
  };
  return { open, scrub, event };
}

export type MoneyEvent = Awaited<ReturnType<ReturnType<typeof moneyClub>["event"]>>;
