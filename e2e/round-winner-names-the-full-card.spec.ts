import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";

/**
 * WHO A ROUND'S WINNER IS NAMED AS, READ WHERE THE PUBLIC SEES IT (B65, gate 1 on #1467).
 *
 * The final report's "Each round" table prints `roundOutcomesFor`'s line for every
 * round. Three closed rounds, each the first of two (the table is drawn only for a
 * tournament with more than one round; the second round has no cards and is not
 * asserted). Par 4 at every hole, scratch players, so net is gross. Worked from the
 * Rules of Golf, not from the code:
 *
 *  1. STROKES (gross). Rule 3.3c: a player must hole out at every hole or is
 *     disqualified; Rule 3.3a: the winner completes the round in the fewest strokes.
 *       Fern: 14 holes, 10 birdies, 4 pars = 46, the lowest figure and a short card.
 *       Gale: 18 holes, 2 birdies, 16 pars = 70.   Hale: 18 holes, 2 bogeys = 74.
 *     Gale is named, "70 gross". Fern, on 46, never is.
 *
 *  2. MODIFIED STABLEFORD (net). Birdie +2, par 0, bogey -1, double or worse -3.
 *       Xavi: 6 birdies, 9 pars, 3 doubles = 12 + 0 - 9 = +3
 *             (on the standard table it would be 18 + 18 + 0 = 36).
 *       Yara: 1 birdie, 17 pars = +2 (standard 3 + 34 = 37).
 *     Xavi is named, "3 pts", as the leaderboard ranks them. Yara on 37 is the
 *     standard table's answer and is the wrong one.
 *
 *  3. STABLEFORD (net), a withdrawn player. Birdie 3, par 2, bogey 1.
 *       Willa: WITHDRAWN, 18 holes, 5 birdies, 13 pars = 15 + 26 = 41.
 *       Bea: 18 pars = 36.   Cato: 16 pars, 2 bogeys = 32 + 2 = 34.
 *     Bea is named, "36 pts". Willa has the best points and is not a contender.
 *
 * Each seeded round is closed by the committee, which is what makes it a result
 * rather than "N still on the course". Invented names, `@example.invalid`.
 */

const par = 4;
/** Eighteen holes: the first `birdies` one under, `doubles` last two over, `bogeys` before those one over; blank past `thru`. */
function card(o: { birdies?: number; bogeys?: number; doubles?: number; thru?: number }): string {
  const thru = o.thru ?? 18;
  const doublesFrom = thru - (o.doubles ?? 0);
  const bogeysFrom = doublesFrom - (o.bogeys ?? 0);
  return JSON.stringify(
    Array.from({ length: 18 }, (_, i) => {
      if (i >= thru) return null;
      if (i < (o.birdies ?? 0)) return par - 1;
      if (i >= doublesFrom) return par + 2;
      if (i >= bogeysFrom) return par + 1;
      return par;
    }),
  );
}

type Field = Array<{ name: string; strokes: string; status?: string }>;
const ROUNDS = {
  strokes: {
    format: "Individual Stroke Play",
    basis: "gross",
    field: [
      { name: "Fern", strokes: card({ birdies: 10, thru: 14 }) },
      { name: "Gale", strokes: card({ birdies: 2 }) },
      { name: "Hale", strokes: card({ bogeys: 2 }) },
    ] as Field,
  },
  modified: {
    format: "Modified Stableford",
    basis: "net",
    field: [
      { name: "Xavi", strokes: card({ birdies: 6, doubles: 3 }) },
      { name: "Yara", strokes: card({ birdies: 1 }) },
    ] as Field,
  },
  withdrawn: {
    format: "Stableford",
    basis: "net",
    field: [
      { name: "Willa", strokes: card({ birdies: 5 }), status: "withdrawn" },
      { name: "Bea", strokes: card({}) },
      { name: "Cato", strokes: card({ bogeys: 2 }) },
    ] as Field,
  },
} as const;
type Kind = keyof typeof ROUNDS;

async function teardown(mark: string) {
  const prisma = new PrismaClient();
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: mark } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: mark } } });
  } finally {
    await prisma.$disconnect();
  }
}

async function seed(mark: string): Promise<Record<Kind, string>> {
  await teardown(mark);
  const prisma = new PrismaClient();
  try {
    const org = await prisma.organization.create({ data: { name: `${mark} Golf Club`, kind: "club" } });
    const tokens = {} as Record<Kind, string>;
    for (const kind of Object.keys(ROUNDS) as Kind[]) {
      const { format, basis, field } = ROUNDS[kind];
      tokens[kind] = `${mark}-${kind}-${randomBytes(6).toString("hex")}`;
      const event = await prisma.event.create({
        data: {
          organizationId: org.id,
          name: `${mark} ${kind}`,
          status: "completed",
          completedAt: new Date(),
          shape: "single",
          format: "stroke",
          dates: "",
          course: `${mark} Heath`,
          city: "",
          address: "",
          regDeadline: "",
          leaderboardVisibility: "public",
          customPars: JSON.stringify(new Array(18).fill(par)),
          customYards: JSON.stringify(new Array(18).fill(380)),
          customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
          shareToken: tokens[kind],
          registrationToken: randomBytes(8).toString("hex"),
        },
      });
      const stages = [];
      for (const i of [0, 1]) {
        stages.push(
          await prisma.stage.create({
            data: {
              eventId: event.id,
              position: i,
              description: `Round ${i + 1}`,
              type: "Stroke Play Round",
              format,
              holes: 18,
              scoringBasis: basis,
              handicapAllowance: 100,
              closedAt: new Date(),
            },
          }),
        );
      }
      for (const [seat, { name, strokes, status }] of field.entries()) {
        const player = await prisma.player.create({
          data: {
            eventId: event.id,
            name: `${name} Example`,
            email: `${mark}-${kind}-${name.toLowerCase()}@example.invalid`,
            handicap: 0,
            seed: seat + 1,
            status: status ?? "confirmed",
          },
        });
        await prisma.scorecard.create({
          data: { eventId: event.id, stageId: stages[0].id, playerId: player.id, strokes, status: "approved" },
        });
      }
    }
    return tokens;
  } finally {
    await prisma.$disconnect();
  }
}

test("the round winner on the final report is the full card, the better table, never a withdrawn player", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const mark = `zz-round-winner-${testInfo.project.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
  const tokens = await seed(mark);
  const errors: string[] = [];
  watchPageErrors(page, errors);
  try {
    /** What the public report says of Round 1, in "Each round". */
    const roundOne = async (kind: Kind) => {
      await page.goto(`/live/${tokens[kind]}/report?bust=${Date.now()}`);
      const table = page.locator("section", { has: page.getByRole("heading", { level: 2, name: "Each round", exact: true }) });
      await expect(table, `${kind}: the report has no "Each round" table`).toBeVisible();
      const row = table.locator(".fr-lines > div").filter({ hasText: "Round 1" });
      await expect(row).toHaveCount(1);
      return row;
    };

    await test.step("strokes: the full card wins and the 14-hole card on 46 is never named", async () => {
      const row = await roundOne("strokes");
      await expect(row).toContainText("Gale Example");
      await expect(row).toContainText("70 gross");
      await expect(row).not.toContainText("Fern Example");
      await expect(row).not.toContainText("46");
    });

    await test.step("Modified Stableford: the leaderboard's winner on its own table, not the standard table's", async () => {
      const row = await roundOne("modified");
      await expect(row).toContainText("Xavi Example");
      await expect(row).toContainText("3 pts");
      await expect(row).not.toContainText("Yara Example");
      await expect(row).not.toContainText("37");
    });

    await test.step("Stableford: a withdrawn player with the best points is not named", async () => {
      const row = await roundOne("withdrawn");
      await expect(row).toContainText("Bea Example");
      await expect(row).toContainText("36 pts");
      await expect(row).not.toContainText("Willa Example");
      await expect(row).not.toContainText("41");
    });

    expect(errors, "a screen threw").toEqual([]);
  } finally {
    await teardown(mark);
  }
});
