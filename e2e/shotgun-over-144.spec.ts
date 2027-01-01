import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, addDays, dayIn } from "./rounds-fixture";
import { withTeeTimesAs } from "./console/teeTimes";

/**
 * B103: A SHOTGUN FOR MORE THAN A SHOTGUN USUALLY HOLDS IS WARNED ABOUT, NEVER REFUSED.
 *
 * The secretary has a field of 148 on an eighteen-hole course (two groups of four a hole is 144). She opens the draw,
 * chooses Shotgun, and is told in plain words that 148 is more than a shotgun usually holds and that some holes will
 * have a third group. The warning does not stop her: Save sheet stays pressable, she saves, and the stored sheet has
 * no start label twice (1A, 1B, 1C, not 1B twice). A field of 144 on the same screen is not warned.
 *
 * The field is read from the fixture, never assumed: 148 invented entries on a zz- club, deleted after. Service workers
 * blocked (a save spec's rule on WebKit). Memory: one browser context and one page, about 150 MB.
 */
const FIELD = 148;

test.describe("shotgun over 144", () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("the secretary is warned, may still draw, and no start label repeats", async ({ browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "one size is enough: the count and the words do not change with the width");
    test.setTimeout(240_000);
    const mark = `zz-shotgun144-${testInfo.project.name}`;
    await dropClub(mark);
    const club = await makeClub(mark, { timeZone: "UTC" });
    try {
      const made = await makeEvent(club, "Big Day", {
        status: "live",
        stages: [{ playedOn: addDays(dayIn("UTC"), 3) }],
        players: 0,
      });
      await prisma.player.createMany({
        data: Array.from({ length: FIELD }, (_, i) => ({
          eventId: made.event.id,
          name: `Zed Entrant ${String(i + 1).padStart(3, "0")}`,
          email: `${mark}-p${i}@example.invalid`,
          handicap: 10,
          seed: i + 1,
          status: "confirmed",
        })),
      });
      const round = made.stages[0].id;
      const confirmed = await prisma.player.count({ where: { eventId: made.event.id, status: "confirmed" } });
      expect(confirmed, "the fixture's field").toBe(FIELD);

      await withTeeTimesAs(browser, baseURL!, testInfo, { club, eventId: made.event.id }, async (screen, page) => {
        await screen.open(round);
        const draw = await screen.openSection("draw");

        await test.step("choosing Shotgun, the secretary is told the field is larger than a shotgun usually holds", async () => {
          await screen.openHow();
          await draw.getByText("Shotgun", { exact: true }).click();
          await expect(draw.getByLabel("Shotgun")).toBeChecked();
          await expect(draw.getByTestId("shotgun-over-warning")).toContainText(
            `${FIELD} players in 37 groups is more than a shotgun usually holds (two groups on each of 18 holes); 1 hole will have a third group.`,
          );
          // The label as written on the screen, not only in the data: the 37th group is Hole 1C.
          await expect(draw.getByText(/Hole 1C\b/).first()).toBeVisible();
        });

        await test.step("it is a warning, not a refusal: she saves the sheet", async () => {
          const save = screen.foot().getByRole("button", { name: "Save sheet" });
          await expect(save).toBeEnabled();
          await save.click();
          await expect
            .poll(
              async () => {
                const row = await prisma.stage.findUnique({ where: { id: round }, select: { teeSheet: true } });
                return (JSON.parse(row?.teeSheet || "{}").groups ?? []).length;
              },
              { timeout: 30_000, message: "the sheet was not saved" },
            )
            .toBeGreaterThan(36);
        });

        await test.step("every start label on the saved sheet is its own, and the extra groups are C", async () => {
          const row = await prisma.stage.findUnique({ where: { id: round }, select: { teeSheet: true } });
          const groups = JSON.parse(row?.teeSheet || "{}").groups as { startHole: number; half?: string; playerIds: string[] }[];
          const labels = groups.map((g) => `${g.startHole}${g.half ?? ""}`);
          expect(new Set(labels).size, "a start label appears twice").toBe(labels.length);
          expect(labels).toContain("1C");
          const placed = groups.flatMap((g) => g.playerIds);
          expect(new Set(placed).size, "a player is in two groups").toBe(placed.length);
          expect(placed.length, "a player is in no group").toBe(FIELD);
        });

        await test.step("a field the course holds is not warned (the control)", async () => {
          const extra = await prisma.player.findMany({ where: { eventId: made.event.id }, select: { id: true }, take: 4, orderBy: { seed: "desc" } });
          await prisma.player.updateMany({ where: { id: { in: extra.map((p) => p.id) } }, data: { status: "withdrawn" } });
          await page.reload();
          await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
          const again = await screen.openSection("draw");
          // The sheet is saved, so the draw controls are shut behind "Re-draw this sheet" (no confirmation; it just opens them).
          await again.getByRole("button", { name: /^Re-draw this sheet/ }).click();
          await screen.openHow();
          await again.getByText("Shotgun", { exact: true }).click();
          await expect(again.getByLabel("Shotgun")).toBeChecked();
          await expect(again.getByTestId("shotgun-over-warning")).toHaveCount(0);
        });
      });
    } finally {
      await dropClub(mark);
    }
  });
});
