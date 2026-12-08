/**
 * A TEST'S OWN DEMO CLUB, TAKEN DOWN (2026-10-24; docs/claude/demo-club.md).
 *
 * A test builds the demo through the app's own `buildDemoClub` — pressed on
 * /owner by the owner spec, called directly by the database tests — under its
 * own `zz-demo` mark, and removes it with this in a `finally`. Only a marked
 * demo, never the bare one a visitor is watching, and only a club carrying the
 * demo's mark (`isDemo`).
 */
import { runMark } from "../scripts/run-mark.mjs";

/** The replay's token on the test server only — production's is a secret in Vercel and GitHub. */
export const E2E_DEMO_REPLAY_TOKEN = "e2e-demo-replay-token-not-for-deployment";

/** This worktree's demo mark: the same in the server Playwright starts (`DEMO_CLUB_MARK`) and in the spec. */
export function demoTestMark(cwd = process.cwd()) {
  return runMark("zz-demo", cwd);
}

/** The club name `demoClubName(mark)` gives, written out for a test that cannot import the app's TypeScript. */
export function demoTestClubName(mark) {
  return `${mark} Quillstone Golf Club`;
}

/**
 * Did the replay bring the demo's cards to the club's clock? Some hole must be written AND the count must be
 * within one minute's turn (3 holes) of what the rule says is due. The first half is not optional: in the
 * first 45 minutes after the club's midnight three holes are due, so "within 3" alone passes with nothing
 * written (QA gate 1 on #1551, 8 Dec). Held by `demo-catch-up.test.ts`.
 */
export function cardsReachTheClock(holes, expected) {
  return holes > 0 && Math.abs(holes - expected) <= 3;
}

export async function removeDemoClub(prisma, mark) {
  if (!String(mark).startsWith("zz-")) throw new Error("Only a test's own demo (a zz- mark) is ever removed.");
  // The demo's catch-up claim (`demoCatchUpKey(mark)` in src/lib/domain/demo-catch-up.ts, written out here).
  await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: `demo-replay-catch-up:${mark}` } } });
  const clubs = await prisma.organization.findMany({
    where: { name: { startsWith: mark }, isDemo: true },
    select: { id: true },
  });
  const ids = clubs.map((c) => c.id);
  if (ids.length === 0) return;
  await prisma.organization.updateMany({ where: { id: { in: ids } }, data: { defaultCourseId: null } });
  await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
  const courses = await prisma.course.findMany({ where: { organizationId: { in: ids } }, select: { id: true } });
  await prisma.tee.deleteMany({ where: { courseId: { in: courses.map((c) => c.id) } } });
  await prisma.course.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.subscription.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids }, isDemo: true } });
}
