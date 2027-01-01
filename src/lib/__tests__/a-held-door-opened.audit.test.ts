import "dotenv/config";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { card, dropTag, leagueAt } from "./held-for-later-fixture";
import { drawnParts, heldClub, uploadOn } from "./held-for-later-screens";

/**
 * SCORE FILES AND LEAGUE PLAY-OFFS WITH THEIR DOORS OPEN (29 Dec 2026, `held-for-later`): both constants false, everything is what staff
 * had before they were held. The file comes in, on the round's screen and on a round of sides; a league is given a size, its settings offer
 * all four answers, and a copy brings the size with it. So opening a door again is the one line, and nothing was taken out behind it.
 *
 * Green before the doors were made, and after.
 *
 *   npx vitest run --config vitest.audit.config.ts a-held-door-opened
 */
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false, LEAGUE_PLAYOFFS_HELD: false }));
const prisma = new PrismaClient();
const TAG = "zz-held-opened";
const session = vi.hoisted(() => ({ email: "zz-held-opened@example.invalid", name: "zz-held-opened secretary", eventId: "", role: "admin", viewRole: "admin", guest: null }));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requireScreen: async () => session }));
vi.mock("@/lib/services/screens-shown", async (original) => ({ ...(await original<object>()), screensShownFor: async () => new Set(), keepingPreview: async (path: string) => path }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/entry",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { cloneEvent, importScores, importTeamScores } = await import("@/app/actions/tournament");
const { setLeagueSettings } = await import("@/app/actions/league");
const { default: EntryPage } = await import("@/app/(app)/entry/page");
const { LeagueSection } = await import("@/components/LeagueSection");

let at: Awaited<ReturnType<typeof heldClub>>;
beforeAll(async () => {
  await dropTag(prisma, TAG);
  at = await heldClub(prisma, TAG);
});
beforeEach(() => {
  session.eventId = at.eventId;
});
afterAll(async () => {
  try {
    await dropTag(prisma, TAG);
  } finally {
    await prisma.$disconnect();
  }
});

describe("score files", () => {
  it("both screens draw Import scores", async () => {
    const opened = async (round: string) => uploadOn(drawnParts(await EntryPage({ searchParams: Promise.resolve({ round }) })));
    expect((await opened(at.medal)).html).toContain("Import scores");
    expect((await opened(at.pairs)).importForSides).toBe(true);
  });

  it("a file of players' cards and one of sides' cards come in", async () => {
    expect(await importScores(at.medal, "strokes", [{ playerId: at.people[0], strokes: card(4) }])).toMatchObject({ ok: true, written: 1 });
    expect(await importTeamScores(at.pairs, [{ playerId: at.people[0], strokes: card(4) }])).toMatchObject({ ok: true, written: 1 });
  });
});

describe("league play-offs", () => {
  const size = async (id: string) => (await prisma.event.findUniqueOrThrow({ where: { id }, select: { leaguePlayoffClubs: true } })).leaguePlayoffClubs;

  it("the settings offer none, 2, 4 and 8, a league is given 4 and then 2, and its copy brings the 2", async () => {
    const l = await leagueAt(prisma, TAG, "league", ["Alder", "Birch", "Cedar", "Damson"], 3);
    session.eventId = l.eventId;
    const html = renderToStaticMarkup((await LeagueSection({ eventId: l.eventId, stageId: l.weeks[0], canEdit: true, drawMoved: false, lock: null }))!);
    const box = /<select id="league-playoffs"[^>]*>(.*?)<\/select>/.exec(html);
    expect([...(box?.[1] ?? "").matchAll(/<option value="(\d)"/g)].map((m) => Number(m[1]))).toEqual([0, 2, 4, 8]);
    for (const n of [4, 2]) {
      expect(await setLeagueSettings({ playoffs: n })).toEqual({ ok: true });
      expect(await size(l.eventId)).toBe(n);
    }
    await prisma.account.create({ data: { eventId: l.eventId, email: session.email, name: session.name, role: "admin" } });
    expect(await cloneEvent(l.eventId, `${TAG} next season`)).toMatchObject({ ok: true });
    const copy = await prisma.event.findFirstOrThrow({ where: { name: `${TAG} next season` }, select: { id: true } });
    expect(await size(copy.id)).toBe(2);
  });
});
