/**
 * The CONTROL for `count-foundation-figures.ts`: seeds one fixture per count into the LOCAL development database,
 * asks the counts to find each, and deletes the fixture in a finally. It is the only file of the pair that writes,
 * and it only ever creates `zz-foundation-counts` rows and deletes them by id. The caller has already refused any
 * host but this machine.
 *
 * A sweep that finds nothing needs a control (docs/claude/sweeps-and-screen-walks.md): without these a count of 0
 * cannot be told from a count that looks in the wrong place.
 */
import "./build-database.mjs"; // FIRST: a preview build must never reach production
import type { PrismaClient } from "@prisma/client";
import type { Counts } from "./count-foundation-figures";

const MARK = "zz-foundation-counts";
const id = (part: string) => `${MARK}-${part}`;

const NINE_PARS = JSON.stringify([4, 4, 3, 5, 4, 4, 3, 4, 5]);
// Eight different values and one repeat: not a permutation of 1..9.
const BAD_NINE_INDEX = JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 8]);

async function seed(prisma: PrismaClient) {
  const org = await prisma.organization.create({ data: { id: id("org"), name: `${MARK} club` } });
  const course = await prisma.course.create({
    data: { id: id("course"), organizationId: org.id, name: `${MARK} nine`, pars: NINE_PARS, yards: "[]", strokeIndex: BAD_NINE_INDEX },
  });
  await prisma.tee.create({ data: { id: id("tee"), courseId: course.id, name: "Control", pars: NINE_PARS, strokeIndex: BAD_NINE_INDEX } });
  await prisma.courseCatalog.create({ data: { id: id("catalog"), name: `${MARK} nine`, pars: NINE_PARS, strokeIndex: BAD_NINE_INDEX } });
  const event = await prisma.event.create({
    data: {
      id: id("event"),
      organizationId: org.id,
      name: `${MARK} event`,
      dates: "2026-01-01",
      course: `${MARK} nine`,
      city: "x",
      address: "x",
      regDeadline: "2026-01-01",
      shareToken: id("share"),
      customPars: NINE_PARS,
      customStrokeIndex: BAD_NINE_INDEX,
    },
  });
  // A nine-hole round, and an eighteen-hole round on a nine-hole course for the match card.
  const nine = await prisma.stage.create({ data: { id: id("stage9"), eventId: event.id, position: 1, type: "Qualification Stage", holes: 9 } });
  const eighteen = await prisma.stage.create({
    data: { id: id("stage18"), eventId: event.id, position: 2, type: "Round Robin", holes: 18, courseId: course.id },
  });
  // 10.5 halves to 5.25, which Rule 6.1b rounds to 5.3: the old unrounded half could cost a stroke.
  const player = await prisma.player.create({ data: { id: id("player"), eventId: event.id, name: `${MARK} player`, seed: 1, handicap: 10.5, handicapType: "18" } });
  await prisma.roundHandicap.create({ data: { id: id("rh"), eventId: event.id, stageId: nine.id, playerId: player.id, frozen: 5, frozenExact: 5.4 } });
  // A nine-hole index typed as 5.25: the unrounded half of 10.5, pasted.
  await prisma.player.create({ data: { id: id("player9"), eventId: event.id, name: `${MARK} nine`, seed: 2, handicap: 5.25, handicapType: "9" } });
  await prisma.member.create({ data: { id: id("member9"), organizationId: org.id, name: `${MARK} member`, handicap: 5.25, handicapType: "9" } });
  const group = await prisma.group.create({ data: { id: id("group"), eventId: event.id, name: `${MARK} group`, position: 1 } });
  // Three holes on a card whose round has nine (the course is nine holes): stored short, not padded.
  await prisma.match.create({
    data: {
      id: id("match"),
      eventId: event.id,
      stageId: eighteen.id,
      groupId: group.id,
      round: 1,
      playerAId: id("player"),
      playerBId: id("player9"),
      holes: JSON.stringify(["A", "H", "B"]),
    },
  });
}

async function cleanup(prisma: PrismaClient) {
  // Deleting the organization takes its course, tees, members, events, stages, players, round handicaps and matches with it.
  await prisma.organization.deleteMany({ where: { id: id("org") } });
  await prisma.courseCatalog.deleteMany({ where: { id: id("catalog") } });
}

export async function runControl(
  prisma: PrismaClient,
  count: (p: PrismaClient) => Promise<Counts>,
  print: (c: Counts) => void,
): Promise<boolean> {
  await cleanup(prisma); // a half-finished earlier control, if any
  let ok = true;
  try {
    await seed(prisma);
    const c = await count(prisma);
    print(c);
    const finds: Array<[string, boolean]> = [
      ["(a) course", c.a.sources.course.ids.includes(id("course"))],
      ["(a) courseCatalog", c.a.sources.courseCatalog.ids.includes(id("catalog"))],
      ["(a) tee", c.a.sources.tee.ids.includes(id("tee"))],
      ["(a) eventCustomCard", c.a.sources.eventCustomCard.ids.includes(id("event"))],
      ["(b1) frozen on an odd-tenth half", c.b.frozenOnAnEighteenIndexWithAnOddTenthHalf.ids.includes(id("rh"))],
      ["(b2) player nine index", c.b.storedNineIndexNotWholeTenths.player.ids.includes(id("player9"))],
      ["(b2) member nine index", c.b.storedNineIndexNotWholeTenths.member.ids.includes(id("member9"))],
      ["(c) short match card", c.c.shortWithSomeHoles.ids.includes(id("match"))],
    ];
    for (const [name, found] of finds) {
      console.log(`CONTROL ${name}: ${found ? "FOUND" : "NOT FOUND"}`);
      if (!found) ok = false;
    }
  } finally {
    await cleanup(prisma);
    const left =
      (await prisma.organization.count({ where: { id: id("org") } })) +
      (await prisma.courseCatalog.count({ where: { id: id("catalog") } })) +
      (await prisma.player.count({ where: { id: { startsWith: MARK } } })) +
      (await prisma.match.count({ where: { id: { startsWith: MARK } } }));
    console.log(`control fixtures left behind: ${left}`);
    if (left !== 0) ok = false;
  }
  return ok;
}
