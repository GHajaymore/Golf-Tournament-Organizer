import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { PARS, SI, NAMES } from "./report-rich-fixture.mjs";

/**
 * FIVE FINISHED, PUBLIC TOURNAMENTS WITH TIES, for the share card and the report's
 * graphics (`e2e/share-card-ties.spec.ts`). Invented names (the rich fixture's),
 * `@example.invalid` addresses, every row under `mark`.
 *
 *   two     ten players, gross: two level on the lead (both drawn on the card).
 *   six     the same, but SIX level on the lead, under an event name long enough to
 *           wrap to two lines: five drawn, the footer says the other one.
 *   fifth   1st, 2nd, 3rd, 4th, then THREE level on 5th: the card ends on 4th.
 *   clear   one clear leader: the control.
 *   points  ten players, scratch Stableford: two level on 36 points, so the report's
 *           points bars show two leaders and the caption says they finished level.
 *
 * A gross card of `total` strokes is par with a stroke added on the first holes, so
 * players on the same total hold the same card and no countback parts them.
 */

const cardOf = (total) =>
  Array.from({ length: 18 }, (_, i) => PARS[i] + (i < total - 72 ? 1 : 0));

export async function teardownTies(mark) {
  const prisma = new PrismaClient();
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: mark } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: mark } } });
  } finally {
    await prisma.$disconnect();
  }
}

export async function seedTies(mark) {
  await teardownTies(mark);
  const prisma = new PrismaClient();
  try {
    const org = await prisma.organization.create({
      data: { name: `${mark} Larchfield Golf Club`, kind: "club", moneyMode: "split" },
    });
    /** @type {Record<string, { eventId: string, shareToken: string, name: string }>} */
    const out = {};
    const make = async (key, name, totals, stage) => {
      const event = await prisma.event.create({
        data: {
          organizationId: org.id,
          name: `${mark} ${name}`,
          status: "completed",
          completedAt: new Date(),
          shape: "single",
          format: "stroke",
          dates: "",
          course: `${mark} Larchfield Links`,
          city: "",
          address: "",
          regDeadline: "",
          leaderboardVisibility: "public",
          moneyMode: "split",
          customPars: JSON.stringify(PARS),
          customYards: JSON.stringify(PARS.map((p) => (p === 3 ? 165 : p === 4 ? 390 : 520))),
          customStrokeIndex: JSON.stringify(SI),
          shareToken: `${mark}-${randomBytes(6).toString("hex")}`,
          registrationToken: randomBytes(8).toString("hex"),
        },
      });
      const st = await prisma.stage.create({
        data: {
          eventId: event.id,
          position: 0,
          description: "Round 1",
          type: "Stroke Play Round",
          format: stage.format,
          holes: 18,
          scoringBasis: "gross",
          handicapAllowance: 100,
          playedOn: "2026-06-06",
          closedAt: new Date(),
        },
      });
      for (const [i, strokes] of totals.entries()) {
        const p = await prisma.player.create({
          data: {
            eventId: event.id,
            name: NAMES[i],
            email: `${mark}-${key}-${i + 1}@example.invalid`,
            handicap: 0,
            seed: i + 1,
            status: "confirmed",
          },
        });
        await prisma.scorecard.create({
          data: { eventId: event.id, stageId: st.id, playerId: p.id, strokes: JSON.stringify(strokes), status: "approved" },
        });
      }
      out[key] = { eventId: event.id, shareToken: event.shareToken, name: event.name };
    };
    const stroke = { format: "Stroke Play" };
    const rest = [81, 82, 83, 84];
    await make("two", "Spring Medal", [72, 72, 74, 75, 76, 77, 78, 79, 80, 81].map(cardOf), stroke);
    await make(
      "six",
      "Larchfield Invitational Championship Trophy Weekend Finals",
      [72, 72, 72, 72, 72, 72, ...rest].map(cardOf),
      stroke,
    );
    await make("fifth", "Autumn Medal", [72, 73, 74, 75, 80, 80, 80, 82, 83, 84].map(cardOf), stroke);
    await make("clear", "Summer Medal", [70, 73, 74, 75, 76, 77, 78, 79, 80, 81].map(cardOf), stroke);
    // Scratch Stableford: par is 2 points, so a bogey on k holes is 36 - k.
    const sf = (k) => Array.from({ length: 18 }, (_, i) => PARS[i] + (i < k ? 1 : 0));
    await make("points", "Society Stableford", [0, 0, 2, 3, 4, 5, 6, 7, 8, 9].map(sf), { format: "Stableford" });
    // Two gross rounds, two players level on 143 at the end: the ladder's two thick lines.
    {
      const rounds = [
        [72, 72, 74, 75, 76, 77, 78, 79, 80, 81],
        [71, 71, 74, 75, 76, 77, 78, 79, 80, 81],
      ];
      // Round 1 + 2 totals: the first two on 143 holding the SAME card in each round, so
      // no countback parts them (a different split of 143 is decided on the last round).
      await make("ladder", "Autumn Championship", rounds[0].map(cardOf), stroke);
      const ev = await prisma.event.findUniqueOrThrow({ where: { id: out.ladder.eventId }, include: { players: { orderBy: { seed: "asc" } } } });
      const second = await prisma.stage.create({
        data: {
          eventId: ev.id,
          position: 1,
          description: "Round 2",
          type: "Stroke Play Round",
          format: "Stroke Play",
          holes: 18,
          scoringBasis: "gross",
          handicapAllowance: 100,
          playedOn: "2026-06-07",
          closedAt: new Date(),
        },
      });
      for (const [i, p] of ev.players.entries()) {
        await prisma.scorecard.create({
          data: { eventId: ev.id, stageId: second.id, playerId: p.id, strokes: JSON.stringify(cardOf(rounds[1][i])), status: "approved" },
        });
      }
    }
    return out;
  } finally {
    await prisma.$disconnect();
  }
}
