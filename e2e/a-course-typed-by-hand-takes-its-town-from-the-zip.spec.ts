import { test, expect } from "./coverage";
import { EventScreen } from "./console/event";
import { prisma, makeClub, dropClub, makeEvent, signIn } from "./rounds-fixture";

/**
 * @redesign: A COURSE TYPED BY HAND TAKES ITS TOWN FROM THE ZIP, AND NOTHING ASKS WHERE THE DEVICE IS (PR 1559).
 *
 * The Golf Product Lead dropped "Use my current location" from the Event screen's Where (8 Dec 2026): it filled in where
 * the organizer stood, usually home, and sent the device's coordinates to an outside lookup. What is left is walked here
 * as the secretary does it: choose "Other (enter manually)", type the course's name, type its zip and see the town come
 * back, then put the town and street in by hand, Save, and find them stored and shown again on a fresh look.
 *
 * The zip lookup (Zippopotam.us) is STUBBED: CI never calls it, and `stubbed` counts the answers so a stub that never fired
 * fails rather than passing on the real service. Service workers are blocked so the stub sees the request (e2e-traps.md).
 * And the header the browser is sent refuses geolocation to every page (`geolocation=()`), read off a real response, not
 * the config text `public-surface.test.ts` reads.
 *
 * One club per project, `zz-zip-town-<project>`, invented names and places, dropped in the `finally`.
 */

test.describe("@redesign", () => {
  test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
  test.describe.configure({ timeout: 120_000 });

  test("the zip fills the town, the town and street typed by hand are saved, and no page may ask for a location", async ({ page, context, baseURL }, testInfo) => {
    const mark = `zz-zip-town-${testInfo.project.name.replace(/[^a-z]/gi, "").toLowerCase()}`;
    const club = await makeClub(mark);
    try {
      const { event } = await makeEvent(club, "Spring Stableford", {
        stages: [{ playedOn: "2099-04-18" }],
        event: { startOn: "2099-04-18", endOn: "2099-04-18", dates: "Apr 18, 2099" },
      });
      await signIn(context, baseURL!, club, event.id);

      // The one outside lookup left on this form, answered here and counted.
      let stubbed = 0;
      await page.route("https://api.zippopotam.us/**", async (route) => {
        stubbed += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ places: [{ "place name": "Zz Millbrook", "state abbreviation": "OH" }] }),
        });
      });

      const screen = new EventScreen(page);
      await screen.open();
      const where = screen.section("where");

      // Other (enter manually), as the secretary picks it.
      await where.getByRole("combobox", { name: "Golf course" }).click();
      await page.getByRole("option", { name: /Other \(enter manually\)/ }).click();

      const course = where.getByLabel("Course name");
      const zip = where.getByLabel("Zip code");
      await expect(course, "Other (enter manually) did not open the course's own boxes").toBeVisible();
      await expect(zip, "the zip box is not on the manual course form").toBeVisible();
      // Asked only once the form is drawn (the zip box above), so a half-loaded page cannot pass it.
      await expect(where.getByRole("button", { name: /current location/i }), "the location button is back").toHaveCount(0);
      await expect(where.locator('[title="Use my current location"]')).toHaveCount(0);

      const typedCourse = `${mark} Larkspur Downs`;
      await course.fill(typedCourse);

      // The zip, left the way a person leaves a box: the town comes back from the lookup.
      await zip.fill("45999");
      await zip.press("Tab");
      const city = where.getByLabel("City", { exact: true });
      const address = where.getByLabel("Address", { exact: true });
      await expect(city, "the zip did not fill in the town").toHaveValue("Zz Millbrook");
      await expect(where.getByText(/Found Zz Millbrook, OH/), "the form did not say what the zip found").toBeVisible();
      await expect(address, "an empty address was not filled from the zip").toHaveValue("Zz Millbrook, OH 45999");
      expect(stubbed, "the zip lookup was never sent to the stub").toBeGreaterThan(0);

      // And by hand: the town corrected and the street typed, over what the lookup gave.
      const typedCity = `${mark} Hollow Creek`;
      const typedAddress = `${mark} 12 Fairway Row, Hollow Creek, OH 45999`;
      await city.fill(typedCity);
      await address.fill(typedAddress);
      await screen.saveAndWait();

      const stored = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { course: true, courseId: true, city: true, address: true } });
      expect(stored.course, "the typed course was not stored").toBe(typedCourse);
      expect(stored.courseId, "a library course was attached to a course typed by hand").toBeNull();
      expect(stored.city, "the town typed by hand was not stored").toBe(typedCity);
      expect(stored.address, "the street typed by hand was not stored").toBe(typedAddress);

      // A fresh look shows what was saved.
      await page.reload();
      await page.locator("[data-event-screen]").waitFor({ state: "visible" });
      const again = screen.section("where");
      await expect(again.getByLabel("Course name")).toHaveValue(typedCourse);
      await expect(again.getByLabel("City", { exact: true })).toHaveValue(typedCity);
      await expect(again.getByLabel("Address", { exact: true })).toHaveValue(typedAddress);

      // What the browser is told: no page of this app may ask where the device is.
      const res = await page.request.get(`${baseURL}/privacy`);
      expect(res.status(), "the privacy page did not answer").toBe(200);
      const policy = res.headers()["permissions-policy"] ?? "";
      expect(policy, "no Permissions-Policy header was sent").toContain("camera=(self)");
      expect(policy, "geolocation is not refused").toContain("geolocation=()");
      expect(policy).not.toContain("geolocation=(self)");
    } finally {
      await dropClub(mark).catch(() => {});
    }
  });
});
