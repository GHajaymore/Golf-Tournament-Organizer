import "dotenv/config";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { dropTag, HELD_STORED_NOTE, leagueAt, type League } from "./held-for-later-fixture";
import { drawnParts, heldClub, uploadOn } from "./held-for-later-screens";

/**
 * WHAT THE SECRETARY IS SHOWN WHILE SCORE FILES AND LEAGUE PLAY-OFFS ARE HELD (29 Dec 2026), through the real page and the real League
 * section, on real rows. Score entry offers no Import scores, on a round of players or of sides; everything else on it stays. League
 * settings ask nothing about play-offs in a league that has none; one that already holds a size is shown that size and No play-offs, with
 * the one line that says when it can still be taken off.
 *
 * With both doors open the same screens are in `a-held-door-opened.audit.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts score-entry-and-league-settings-while-held
 */
const prisma = new PrismaClient();
const TAG = "zz-held-screens";
const session = vi.hoisted(() => ({ email: "zz-held-screens@example.invalid", name: "zz-held-screens secretary", eventId: "", role: "admin", viewRole: "admin", guest: null }));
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

const { default: EntryPage } = await import("@/app/(app)/entry/page");
const { LeagueSection } = await import("@/components/LeagueSection");

let at: Awaited<ReturnType<typeof heldClub>>;
beforeAll(async () => {
  await dropTag(prisma, TAG);
  at = await heldClub(prisma, TAG);
  session.eventId = at.eventId;
});
afterAll(async () => {
  try {
    await dropTag(prisma, TAG);
  } finally {
    await prisma.$disconnect();
  }
});

describe("Score entry", () => {
  const opened = async (round: string) => drawnParts(await EntryPage({ searchParams: Promise.resolve({ round }) }));

  it("on a round of players: no Import scores, and Whole field, the cards and Clear scores are where they were", async () => {
    session.eventId = at.eventId;
    const { html } = uploadOn(await opened(at.medal));
    expect(html, "CONTROL: the entry screen is drawn").toContain("Whole field");
    expect(html).toContain("Clear scores</button>");
    expect(html).not.toContain("Import scores");
  });

  it("on a round of sides: no Import scores, and the sides' cards are there", async () => {
    session.eventId = at.eventId;
    const { importForSides, sideCards } = uploadOn(await opened(at.pairs));
    expect(sideCards, "CONTROL: the sides' own screen is drawn").toBe(true);
    expect(importForSides, "the sides' screen draws the file reader").toBe(false);
  });
});

describe("League settings", () => {
  const settings = async (league: League) => {
    session.eventId = league.eventId;
    const html = renderToStaticMarkup((await LeagueSection({ eventId: league.eventId, stageId: league.weeks[0], canEdit: true, drawMoved: false, lock: null }))!);
    const box = /<select id="league-playoffs"[^>]*>(.*?)<\/select>/.exec(html);
    return { html, sizes: box ? [...box[1].matchAll(/<option value="(\d)"/g)].map((m) => Number(m[1])).sort() : null };
  };

  it("a league with no play-offs is asked nothing about them, and its other settings are there", async () => {
    const { html, sizes } = await settings(await leagueAt(prisma, TAG, "table", ["Alder", "Birch"], 2));
    for (const box of ["league-points", "league-pairs", "league-absent"]) expect(html, "CONTROL").toContain(`id="${box}"`);
    expect(sizes, "the settings offer play-offs").toBeNull();
    expect(html).not.toMatch(/play-off/i);
  });

  it("the switch a tournament with no league is offered says nothing of play-offs", async () => {
    const l = await leagueAt(prisma, TAG, "not yet", ["Alder", "Birch"], 2);
    await prisma.event.update({ where: { id: l.eventId }, data: { leaguePoints: "" } });
    const { html, sizes } = await settings(l);
    expect(html, "CONTROL").toContain("Choose a scoring system to switch it on");
    expect(sizes).toBeNull();
  });

  it("a league that holds play-offs for 4 is shown that and No play-offs, no other size, and the line that says when they can come off", async () => {
    const { html, sizes } = await settings(await leagueAt(prisma, TAG, "stored", ["Alder", "Birch", "Cedar", "Damson"], 3, 4));
    expect(sizes).toEqual([0, 4]);
    expect(html).toContain(HELD_STORED_NOTE);
    expect(html, "CONTROL: its play-offs are still on the screen").toContain("Season table");
  });
});
