import { test, expect } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, addDays, dayIn } from "./rounds-fixture";
import { withTeeTimesAs } from "./console/teeTimes";
import { minutesOfTeeTime } from "../src/lib/domain/tee-sheet";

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
          await draw.getByText("Shotgun", { exact: true }).click();
          await expect(draw.getByLabel("Shotgun")).toBeChecked();
          await expect(draw.getByTestId("shotgun-over-warning")).toContainText(
            `${FIELD} players in 37 groups is more than a shotgun usually holds (two groups on each of 18 holes); 1 hole will have a third group.`,
          );
          // The label as written on the screen, not only in the data: the 37th group is Hole 1C.
          await expect(draw.getByText(/Hole 1C\b/).first()).toBeVisible();
        });

        await test.step("it is a warning, not a refusal: she saves the sheet", async () => {
          const save = draw.getByRole("button", { name: "Save sheet" });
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

/**
 * THE START INTERVAL: A CLEARED BOX RETYPED IS WHAT WAS TYPED (follow-up to #1544, F2).
 *
 * The secretary opens the draw on a round with no sheet, One tee. The interval box shows the screen's minutes; she
 * clears it and types 8. Until this change the box was bound to a number with a fallback of 10: cleared, it was 10
 * again at once, React wrote "10" back, and the 8 went beside it, so the box read "108" (or "810") and the sheet was
 * drawn 108 minutes apart. Now it reads 8, Save sheet stores groups 8 minutes apart, and after a reload the re-draw
 * starts at 8. Then she empties the box and leaves it: the box says it is empty, under itself, and Save sheet sends
 * nothing (no request) and the stored sheet is unchanged.
 *
 * The field is read from the fixture: 8 invented entries on a zz- club (`makeClub`: `signedInNow`, `@example.invalid`),
 * deleted in a `finally`. Service workers blocked (`withTeeTimesAs`). Memory: one context and one page, about 150 MB.
 */
test.describe("the start interval", () => {
  test.afterAll(async () => {
    await prisma.$disconnect();
  });

  test("a cleared interval retyped as 8 draws the sheet 8 minutes apart; an empty one saves nothing", async ({ browser, baseURL }, testInfo) => {
    test.skip(!["desktop", "phone"].includes(testInfo.project.name), "walked at laptop and phone size");
    test.setTimeout(180_000);
    const mark = `zz-teeinterval-${testInfo.project.name}`;
    await dropClub(mark);
    const club = await makeClub(mark, { timeZone: "UTC" });
    try {
      const made = await makeEvent(club, "Interval Medal", { status: "live", stages: [{ playedOn: addDays(dayIn("UTC"), 3) }], players: 8 });
      const round = made.stages[0].id;
      const field = await prisma.player.count({ where: { eventId: made.event.id, status: "confirmed" } });
      expect(field, "the fixture's field must make at least two groups").toBeGreaterThan(4);
      const stored = async () => {
        const row = await prisma.stage.findUniqueOrThrow({ where: { id: round }, select: { teeSheet: true } });
        return { raw: row.teeSheet ?? "", groups: (JSON.parse(row.teeSheet || "{}").groups ?? []) as { time: string; startHole: number }[] };
      };
      /** Minutes between the first two groups off the same tee, as stored. */
      const gap = async () => {
        const { groups } = await stored();
        const [a, b] = groups.map((g) => minutesOfTeeTime(g.time));
        return groups.length > 1 && a !== null && b !== null ? b - a : null;
      };
      expect((await stored()).groups, "the round already has a sheet").toEqual([]);

      await withTeeTimesAs(browser, baseURL!, testInfo, { club, eventId: made.event.id }, async (screen, page) => {
        await screen.open(round);
        let draw = await screen.openSection("draw");
        const intervalBox = () => draw.getByLabel("Interval (min)");
        const emptyWords = () => draw.locator('p[role="alert"]').filter({ hasText: "The interval is empty." });

        await test.step("One tee, the box cleared and 8 typed: it reads 8, never 108", async () => {
          await draw.getByText("One tee", { exact: true }).click();
          await expect(draw.getByLabel("One tee")).toBeChecked();
          const box = intervalBox();
          await expect(box).toBeVisible();
          const opening = await box.inputValue();
          expect(opening, "the interval box opened empty").not.toBe("");
          expect(opening, "pick a figure the box does not already hold").not.toBe("8");
          await box.fill("");
          await box.pressSequentially("8");
          await expect(box, "the cleared box was refilled beside what was typed").toHaveValue("8");
          await box.press("Tab");
          await expect(box).toHaveValue("8");
          await expect(emptyWords()).toHaveCount(0);
        });

        await test.step("Save sheet stores the groups 8 minutes apart", async () => {
          await draw.getByRole("button", { name: "Save sheet" }).click();
          await expect.poll(gap, { timeout: 30_000, message: "a cleared interval retyped as 8 did not store groups 8 minutes apart" }).toBe(8);
        });

        await test.step("after a reload, the re-draw starts at 8", async () => {
          await page.reload();
          await expect(page.getByRole("heading", { level: 1, name: "Tee times & draw" })).toBeVisible();
          draw = await screen.openSection("draw");
          const redraw = draw.getByRole("button", { name: /^Re-draw this sheet/ });
          // The button goes once pressed; pressed again only if a press before the page woke was lost.
          await expect(async () => {
            if (await redraw.isVisible()) await redraw.click();
            await expect(intervalBox()).toBeVisible({ timeout: 2_000 });
          }).toPass({ timeout: 20_000 });
          await expect(intervalBox(), "the saved sheet's interval did not come back").toHaveValue("8");
        });

        await test.step("emptied and left, the box says so under itself and Save sheet sends nothing", async () => {
          const before = (await stored()).raw;
          const box = intervalBox();
          await box.fill("");
          await box.press("Tab");
          await expect(emptyWords(), "an empty interval box said nothing").toBeVisible();
          await expect(emptyWords()).toHaveText("The interval is empty. Type a whole number from 1 to 30.");
          await expect(box, "the empty box was refilled").toHaveValue("");
          // A server action is a POST carrying `next-action` (as `coverage.ts` counts saves in flight).
          let posts = 0;
          const count = (r: { method(): string; headers(): Record<string, string> }) => {
            if (r.method() === "POST" && r.headers()["next-action"]) posts++;
          };
          page.on("request", count);
          await draw.getByRole("button", { name: "Save sheet" }).click();
          await expect(emptyWords()).toBeVisible();
          page.off("request", count);
          expect(posts, "Save sheet sent a save with an empty interval").toBe(0);
          expect((await stored()).raw, "an empty interval changed the stored sheet").toBe(before);
        });
      });
    } finally {
      await dropClub(mark);
    }
  });
});
