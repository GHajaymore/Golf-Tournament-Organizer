import "dotenv/config";
import type { ReactElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { EntryMatch } from "@/components/ScoreEntryClient";
import { startCalled } from "../../../scripts/qa/put-back-account.mjs";
import { WHO, aMatch, session, type Fixture, type OnRealRows, type Press } from "./put-back-club";

/**
 * AN ENTRY COMES BACK AFTER THE PAGE IS OPENED AGAIN, ON THE PAGE ITSELF (QA, 20 Dec 2026).
 *
 * `an-entry-comes-back.audit.test.ts` plays a reload too, with a page made by hand, and that one says nothing of the entry the
 * club keeps. Here every opening of the page is the real one: Score entry is asked for its page as Next asks it, and the match
 * it carries is what the screen is given. Nothing here says what that match must hold. It is judged by what a person sees.
 *
 * What must be, worked by hand from the approved design. A Final result stands, 2&1 to the first player. One 5 on his card, and
 * nothing on the other's, decides no hole (Rule 3.2a: a hole is won by the lower score, and there is only one), so the club
 * holds no result while it is on. When no score that went over the result is left on a card it is back, by the same save: still
 * whoever entered it first, waiting for approval.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-entry-comes-back-after-a-reload.audit.test.ts
 */
vi.mock("@/app/actions/tournament", async (original) => (await import("./put-back-club")).watched(await original<typeof import("@/app/actions/tournament")>()));
vi.mock("@/lib/services/match-from-cards", async (original) =>
  (await import("./put-back-club")).inTwoSteps(await original<typeof import("@/lib/services/match-from-cards")>()),
);
vi.mock("@/components/HoleByHoleCard", async () => ({ HoleByHoleCard: (await import("./put-back-club")).strokeBox }));
vi.mock("@/components/CoursePicker", () => ({ CoursePicker: () => null }));
vi.mock("@/components/RoomLink", () => ({ default: (p: { children: ReactElement }) => p.children }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
  redirect: (to: string) => {
    throw new Error(`the page went to ${to}`);
  },
}));
// The desk is signed in. Who may open the page is other tests' subject.
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => ({ ...session, guest: null }), setActiveEvent: async () => {} }));
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requireScreen: async () => ({ ...session, guest: null }) }));
vi.mock("@/lib/services/screens-shown", async (original) => ({
  ...(await original<object>()),
  screensShownFor: async () => new Set(),
  keepingPreview: async (path: string) => path,
}));

const { prisma } = await import("@/lib/db");
const { default: EntryPage } = await import("@/app/(app)/entry/page");

const TAG = "ZZ-AUDIT-RELOADBACK";
const FOURS = JSON.stringify(new Array(18).fill(4));

/** How often the real page was asked, so a row that never opened it cannot be green. */
let opened = 0;
/** This match, out of everything the real page hands to anything it draws. */
async function fromThePage(stageId: string, matchId: string): Promise<EntryMatch> {
  opened += 1;
  const page: unknown = await EntryPage({ searchParams: Promise.resolve({ round: stageId }) });
  const found: EntryMatch[] = [];
  const met = new WeakSet<object>();
  const walk = (node: unknown): void => {
    if (typeof node !== "object" || node === null || met.has(node)) return;
    met.add(node);
    if ("id" in node && node.id === matchId && "aStrokes" in node) found.push(node as unknown as EntryMatch);
    // An element holds its parts in its props; its own workings are nobody's screen.
    for (const part of Object.values("props" in node ? (node.props as object) : node)) walk(part);
  };
  walk(page);
  if (found.length !== 1) throw new Error(`the page hands this match to the screen ${found.length} times, and this test reads it once`);
  return found[0];
}

const at: Fixture = { eventId: "", stageId: "", groupId: "", a: "", b: "", page: (matchId) => fromThePage(at.stageId, matchId) };

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await scrub();
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} day`, dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}`, format: "match", status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      customPars: FOURS, customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  session.eventId = at.eventId = event.id;
  at.groupId = (await prisma.group.create({ data: { eventId: event.id, name: "A", position: 0 } })).id;
  const entry = (who: string, seed: number) =>
    prisma.player.create({ data: { eventId: event.id, groupId: at.groupId, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`.toLowerCase(), handicap: 0, seed, status: "confirmed" } });
  at.a = (await entry("kit", 1)).id;
  at.b = (await entry("lou", 2)).id;
  at.stageId = (
    await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", holes: 18, scoringBasis: "gross", lineupPublished: true } })
  ).id;
}, 120_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const strokes = (cell: "A1" | "A2", value: number | null, way: "answered" | "none" = "answered"): Press => ({ by: "mine", did: "score", way, cell, value });
const reload: Press = { by: "mine", did: "reload", way: "answered" };
const saveNow: Press = { by: "mine", did: "save now", way: "answered" };
/** Said where somebody else's entry is drawn in place of yours. Nobody else has been near this match. */
const SOMEBODY_ELSE = "somebody else entered this match";

/** One match with 2&1 entered an hour ago, played with the real page opened each time, and cleaned up whatever happens. */
async function played(steps: (m: { press: (p: Press) => Promise<string>; match: OnRealRows }) => Promise<void>) {
  opened = 0;
  const match = await aMatch(at, { start: startCalled("a Final result"), presses: [strokes("A1", 5)] });
  try {
    await match.open();
    expect(await match.holds(), "CONTROL: it starts as 2&1").toMatchObject({ margin: "2&1", status: "pending", author: WHO.start });
    expect(match.text(), "CONTROL: the screen shows a result it is given").toContain("2&1");
    await steps({
      match,
      press: async (p) => {
        const { told } = await match.press(p, []);
        const broke = told.find((t) => t.answer.startsWith("broke"));
        expect(broke, "a save broke").toBeUndefined();
        return match.text();
      },
    });
  } finally {
    await match.close();
  }
}
/** No result at the club, and these scores on the first player's card. */
const away = (a1: number | null, a2: number | null) => ({ margin: null, says: "no result", cards: { A1: a1, A2: a2, B1: null } });
/** The result back: 2&1, waiting for approval, the first person's, and no score on either card. */
const back = { margin: "2&1", status: "pending", author: WHO.start, cards: { A1: null, A2: null, B1: null } };

describe("the page is opened again with a score over a Final result", () => {
  it("the score comes off after it: 2&1 is back, is shown, and nobody is told that somebody else entered it", () =>
    played(async ({ press, match }) => {
      await press(strokes("A1", 5));
      expect(await match.holds()).toMatchObject(away(5, null));
      const again = await press(reload);
      expect(opened, "CONTROL: the real page was opened twice").toBe(2);
      expect(again, "CONTROL: 2&1 is not on the screen while the score is over it").not.toContain("2&1");
      const from = Date.now();
      const screen = await press(strokes("A1", null));
      const holds = await match.holds();
      expect(holds, "one save should bring 2&1 back").toMatchObject(back);
      expect(holds.at, "a result that came back now would read as signed off by itself").toBeGreaterThanOrEqual(from - 20);
      expect(screen, "the club has 2&1 and the screen does not show it").toContain("2&1");
      expect(screen, "the first person's own result was called somebody else's").not.toContain(SOMEBODY_ELSE);
    }));

  it("the score comes off with no signal: 2&1 is on the screen at once, the club is as it was, and Save them now puts it back", () =>
    played(async ({ press, match }) => {
      await press(strokes("A1", 5));
      expect(await press(reload), "CONTROL: 2&1 is not on the screen while the score is over it").not.toContain("2&1");
      const screen = await press(strokes("A1", null, "none"));
      expect(await match.holds(), "nothing arrived, so the club still has the 5 and no result").toMatchObject(away(5, null));
      expect(screen, "the page was told of the result under the score, and the screen does not show it").toContain("2&1");
      await press(saveNow);
      expect(await match.holds(), "sent again, it did not bring 2&1 back").toMatchObject(back);
      expect(match.text()).not.toContain(SOMEBODY_ELSE);
    }));

  it("two scores, with the page opened again after each press: it is back with the second one off, and not before", () =>
    played(async ({ press, match }) => {
      await press(strokes("A1", 5));
      await press(reload);
      await press(strokes("A2", 4));
      await press(reload);
      expect(await match.holds()).toMatchObject(away(5, 4));
      const one = await press(strokes("A1", null));
      expect(await match.holds(), "2&1 came back with a score still over it").toMatchObject(away(null, 4));
      expect(one, "the screen shows 2&1 with a score still over it").not.toContain("2&1");
      await press(reload);
      const none = await press(strokes("A2", null));
      expect(await match.holds(), "the last score is off and 2&1 is not back").toMatchObject(back);
      expect(none).toContain("2&1");
      expect(none).not.toContain(SOMEBODY_ELSE);
      expect(await press(reload), "opened once more, the page shows what the club holds").toContain("2&1");
      expect(opened, "CONTROL: every opening was the real page").toBe(5);
    }));
});
