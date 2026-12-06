import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * The board's cache, stood down for the duration.
 *
 * `liveBoard` wraps its builder in `unstable_cache`, which throws outside a
 * Next request — "Invariant: incrementalCache missing" — so without this the
 * cells below measure nothing but the absence of a server. Replacing it with the
 * identity function runs the REAL builder, which is the code the gate lives
 * in; the caching itself is Next's to test.
 */
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: () => {},
  revalidatePath: () => {},
}));
/** The secretary, for the one cell that goes through a server action. */
const auth = vi.hoisted(() => ({ session: null as null | Record<string, string> }));
vi.mock("@/lib/auth", () => ({ getSession: async () => auth.session }));
import { organizationAllows, entitlementForEvent } from "@/lib/services/entitlements";
import { honoursBoard } from "@/lib/services/honours";
import { confirmChampion } from "@/app/actions/roster";
import { HONOURS_LOCKED, PLANS } from "@/lib/plans";
import { liveBoard } from "@/lib/services/live-board";
import { saveOrganizationBranding, saveOrganizationTheme } from "@/app/actions/organization";
import { clubLookForEvent } from "@/lib/services/club-look";
import { emailBrandFor } from "@/lib/services/email-brand";
import { GET } from "@/app/api/logo/[org]/route";
import { CLUB_BRANDING_REFUSED } from "@/lib/plans";
import { DEFAULT_CLUB_THEME } from "@/lib/themes";

/**
 * A GATE THAT MOVES WITH THE TIER, PROVED AGAINST REAL ROWS.
 *
 * Ajay, 2026-09-18: "while building please start gating the features we need to
 * provide per tiers. And make it dynamic."
 *
 * The dynamic half is `Subscription.featureOverrides` — one club's exceptions
 * to its tier, as JSON. It exists for grandfathering, for trialling one
 * capability, and for switching something off for a single tenant at three in
 * the morning without a deploy.
 *
 * IT IS ALSO WHAT MAKES ANY OF THIS TESTABLE TODAY. The tiers are not decided,
 * so every new capability is ON for every plan — and a gate that never refuses
 * anybody cannot be told apart from no gate at all. Flipping the override off
 * for one fixture club is how these cells watch the sink actually refuse,
 * months before a ladder says it should.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-TIERGATE";

let orgId = "";
let eventId = "";

async function scrub() {
  const orgs = await prisma.organization.findMany({
    where: { name: { startsWith: TAG } },
    select: { id: true },
  });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  if (orgs.length) {
    await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  }
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** Whatever this club's exceptions are right now. */
const setOverrides = (json: string) =>
  prisma.subscription.update({ where: { organizationId: orgId }, data: { featureOverrides: json } });

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({
    data: {
      name: `${TAG} Heathland Club`,
      kind: "club",
      // A real subscription row, because the override lives ON it — and
      // because a plan check that never runs proves nothing about the rule.
      subscription: { create: { plan: "free", status: "active", provider: "stripe" } },
    },
  });
  orgId = org.id;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: orgId,
        name: `${TAG} Club Championship`,
        status: "completed", shape: "series", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
        shareToken: `${TAG.toLowerCase()}-share`,
        registrationToken: `${TAG.toLowerCase()}-reg`,
      },
    })
  ).id;

  /**
   * Two champions, so an empty board is a REFUSAL rather than a club with no
   * history — the difference every cell here turns on.
   *
   * Each carries its own `playerId`, because `@@unique([eventId, playerId])`
   * means two entries against one event with no player are the same row. The
   * first version of this fixture wrote both with an empty playerId and the
   * constraint rejected the second, which is the schema being right: one
   * tournament has one champion.
   */
  await prisma.honoursEntry.createMany({
    data: [2024, 2025].map((year) => ({
      organizationId: orgId,
      eventId,
      eventName: `${TAG} Club Championship ${year}`,
      dates: "",
      year,
      playerId: `${TAG.toLowerCase()}-champ-${year}`,
      championName: `${TAG} Champion ${year}`,
      confirmedBy: `${TAG} Secretary`,
      note: "",
    })),
  });
});

beforeEach(async () => {
  await setOverrides("");
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the honours board, gated at the sink", () => {
  it("is on for every tier today, because no ladder has been decided", async () => {
    expect(await organizationAllows(orgId, "honours")).toBe(true);
    const board = await honoursBoard(orgId);
    expect(board.flatMap((y) => y.entries).length, "the club cannot see its own champions").toBe(2);
  });

  it("withholds the NAMES, not just the screen, when it is switched off", async () => {
    await setOverrides('{"honours":false}');

    expect(await organizationAllows(orgId, "honours")).toBe(false);
    const board = await honoursBoard(orgId);
    // The rows are still in the database — nothing has been deleted — and the
    // response carries none of them. A caller trusted to hide what it was
    // handed is a caller that will one day forget to.
    expect(board).toEqual([]);
    expect(await prisma.honoursEntry.count({ where: { organizationId: orgId } })).toBe(2);
  });

  it("refuses the WRITE too, so a name is never kept where it cannot be shown", async () => {
    // Read-gated but write-open was the state until 2026-09-29: a club without
    // the board could still confirm a champion into a row nothing would show.
    auth.session = { eventId, role: "admin", viewRole: "admin", email: "zz-tiergate@example.invalid", name: `${TAG} Secretary` };
    await setOverrides('{"honours":false}');
    const refused = await confirmChampion(eventId);
    expect(refused.ok).toBe(false);
    expect("error" in refused && refused.error).toBe(HONOURS_LOCKED);
    expect(await prisma.honoursEntry.count({ where: { organizationId: orgId } })).toBe(2);

    // CONTROL: with the board on, the same call gets past the plan and is
    // answered on the tournament instead (it has no results to crown anyone).
    await setOverrides("");
    const onPlan = await confirmChampion(eventId);
    expect("error" in onPlan && onPlan.error).not.toBe(HONOURS_LOCKED);
    auth.session = null;
  });

  it("names the tier it is on, from the plans themselves", () => {
    // The copy says Birdie and above; the flags must agree, or the lock tells
    // a club to buy a tier that would not give it the board either.
    expect(HONOURS_LOCKED).toContain(`${PLANS.society.name} and above`);
    expect(PLANS.society.features.honours).toBe(true);
    expect(PLANS.club.features.honours).toBe(true);
    expect(PLANS.free.features.honours).toBe(false);
  });

  it("comes straight back when the exception is lifted", async () => {
    await setOverrides('{"honours":false}');
    expect(await honoursBoard(orgId)).toEqual([]);

    await setOverrides("");
    expect((await honoursBoard(orgId)).flatMap((y) => y.entries).length).toBe(2);
  });
});

describe("the public board, gated where it is built", () => {
  it("is on for every tier today", async () => {
    expect(await organizationAllows(orgId, "publicBoard")).toBe(true);
    // A board for a completed event with no rounds is thin, but it EXISTS —
    // which is the difference this cell and the next one turn on.
    expect(await liveBoard(eventId)).not.toBeNull();
  });

  it("gives back nothing at all when the tier does not include it", async () => {
    /**
     * NULL is the answer on purpose. `/live/[token]` already answers 404
     * identically for a wrong token and for a board the organizer has
     * unpublished — so that switching a link off never confirms the tournament
     * exists — and a tier that excludes the public board lands in exactly that
     * answer rather than inventing a new one that leaks.
     *
     * A SECOND EVENT, so nothing here can be answered by the previous cell's
     * work. The cache is mocked away at the top of this file — it throws
     * outside a Next request — but a fresh event also means the builder runs
     * from nothing, which is the state a real spectator's first request is in.
     */
    const other = await prisma.event.create({
      data: {
        organizationId: orgId,
        name: `${TAG} Autumn Meeting`,
        status: "completed", shape: "series", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
        shareToken: `${TAG.toLowerCase()}-share-2`,
        registrationToken: `${TAG.toLowerCase()}-reg-2`,
      },
    });

    await setOverrides('{"publicBoard":false}');
    expect(await organizationAllows(orgId, "publicBoard")).toBe(false);
    expect(await liveBoard(other.id), "the board was built for a club without it").toBeNull();
  });
});

describe("one club's exceptions to its tier", () => {
  it("grants what the tier does not — the grandfathering case", async () => {
    // `whiteLabel` is off on free and on for the paid tier. This club is free.
    expect(await organizationAllows(orgId, "whiteLabel")).toBe(false);
    await setOverrides('{"whiteLabel":true}');
    expect(await organizationAllows(orgId, "whiteLabel")).toBe(true);
  });

  it("reaches the gates that ask per EVENT as well", async () => {
    /**
     * `entitlementForEvent` resolved the plan key and asked the tier alone, so
     * an override would have been honoured by half the app's gates and ignored
     * by the other half — including the three that spend money. A club
     * grandfathered into card reading would have been refused at the one place
     * it mattered.
     */
    expect((await entitlementForEvent(eventId, "cardScan")).allowed).toBe(false);
    await setOverrides('{"cardScan":true}');
    expect(
      (await entitlementForEvent(eventId, "cardScan")).allowed,
      "the per-event gate ignored this club's own exception",
    ).toBe(true);
  });

  it("ignores a typo instead of locking the club out", async () => {
    // The column is hand-edited; that is its purpose. Junk has to degrade to
    // the tier rather than take a club's board away mid-season.
    for (const junk of ["{not json", '{"honours":"yes"}', '{"nonsense":true}', "[]"]) {
      await setOverrides(junk);
      expect(await organizationAllows(orgId, "honours"), `${junk} changed the answer`).toBe(true);
      expect((await honoursBoard(orgId)).flatMap((y) => y.entries).length, junk).toBe(2);
    }
  });
});

/**
 * CLUB BRANDING, GATED WHERE IT IS RESOLVED AND WHERE IT IS SAVED (Ajay, 6 Dec 2026:
 * Par shows nothing of the club). The fixture club is `free` with `planTermsApply`
 * false, so it is GRANDFATHERED and keeps its look; each cell that needs a real
 * Par club sets `planTermsApply: true` and the group restores it.
 */
describe("club branding, gated where it is resolved and where it is saved", () => {
  const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const PIXEL_2 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const setPlan = (plan: string, termsApply: boolean) =>
    prisma.subscription.update({ where: { organizationId: orgId }, data: { plan, planTermsApply: termsApply } });
  const stored = () =>
    prisma.organization.findUniqueOrThrow({ where: { id: orgId }, select: { name: true, logoUrl: true, themeKey: true, themeHex: true, themeAppearance: true } });

  beforeEach(async () => {
    auth.session = { eventId, role: "admin", viewRole: "admin", email: "zz-tiergate@example.invalid", name: `${TAG} Secretary` };
    await setOverrides("");
    await setPlan("free", true);
    await prisma.organization.update({ where: { id: orgId }, data: { logoUrl: "", themeKey: "verdigris", themeHex: "", themeAppearance: "light" } });
  });
  afterAll(async () => {
    auth.session = null;
    await setOverrides("");
    await setPlan("free", false);
  });

  it("Par refuses a new logo, and the row is unchanged", async () => {
    const r = await saveOrganizationBranding(`${TAG} Heathland Club`, "", PIXEL);
    expect(r.ok).toBe(false);
    expect(r.error).toBe(CLUB_BRANDING_REFUSED);
    expect((await stored()).logoUrl).toBe("");
  });

  it("Par refuses a logo link before the server fetches it", async () => {
    const r = await saveOrganizationBranding(`${TAG} Heathland Club`, "", "https://example.invalid/logo.png");
    expect(r.error).toBe(CLUB_BRANDING_REFUSED);
  });

  it("a Par rename keeps the stored logo's bytes", async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { logoUrl: PIXEL } });
    const r = await saveOrganizationBranding(`${TAG} Heathland Club Renamed`, "", PIXEL);
    expect(r.ok, r.error).toBe(true);
    const row = await stored();
    expect(row.name).toBe(`${TAG} Heathland Club Renamed`);
    expect(row.logoUrl).toBe(PIXEL);
    await prisma.organization.update({ where: { id: orgId }, data: { name: `${TAG} Heathland Club` } });
  });

  it("a Par club can remove its logo, and a non-string payload is refused cleanly rather than thrown", async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { logoUrl: PIXEL } });
    expect((await saveOrganizationBranding(`${TAG} Heathland Club`, "", "")).ok).toBe(true);
    expect((await stored()).logoUrl).toBe("");
    const odd = await saveOrganizationBranding(`${TAG} Heathland Club`, "", 42 as unknown as string);
    expect(odd.ok).toBe(false);
  });

  it("Par refuses a colour change, and accepts light or dark and the reset to TourneyHQ's colours", async () => {
    const refused = await saveOrganizationTheme("custom", "#3a6ea5", "fairway", "", "light");
    expect(refused.error).toBe(CLUB_BRANDING_REFUSED);
    expect((await stored()).themeKey).toBe("verdigris");
    const appearance = await saveOrganizationTheme("verdigris", "", DEFAULT_CLUB_THEME.secondaryKey, "", "dark");
    expect(appearance.ok, appearance.error).toBe(true);
    expect((await stored()).themeAppearance).toBe("dark");
    // A held custom colour: the reset to the default is never refused.
    await prisma.organization.update({ where: { id: orgId }, data: { themeKey: "custom", themeHex: "#3a6ea5" } });
    const reset = await saveOrganizationTheme(DEFAULT_CLUB_THEME.accentKey, "", DEFAULT_CLUB_THEME.secondaryKey, "", "dark");
    expect(reset.ok, reset.error).toBe(true);
  });

  it("an override allows what Par refuses, and the look then shows", async () => {
    await setOverrides('{"clubBranding":true}');
    const r = await saveOrganizationBranding(`${TAG} Heathland Club`, "", PIXEL);
    expect(r.ok, r.error).toBe(true);
    expect((await clubLookForEvent(eventId)).brand).not.toBeNull();
  });

  it("a grandfathered club keeps its look", async () => {
    await setPlan("free", false);
    await prisma.organization.update({ where: { id: orgId }, data: { logoUrl: PIXEL } });
    expect((await clubLookForEvent(eventId)).brand?.name).toBeTruthy();
  });

  it("a downgrade hides the look everywhere but keeps the bytes, and an upgrade brings it back", async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { logoUrl: PIXEL, themeKey: "sunset" } });
    await setPlan("society", true);
    expect((await clubLookForEvent(eventId)).brand).not.toBeNull();
    expect((await liveBoard(eventId))?.brand).not.toBeNull();
    expect(await emailBrandFor(orgId, "https://example.invalid")).toBeDefined();
    const shown = await GET(new Request("http://x"), { params: Promise.resolve({ org: orgId }) });
    expect(shown.status).toBe(200);

    await setPlan("free", true);
    expect((await clubLookForEvent(eventId)).brand).toBeNull();
    expect((await clubLookForEvent(eventId)).theme.accentKey).toBe(DEFAULT_CLUB_THEME.accentKey);
    expect((await liveBoard(eventId))?.brand ?? null).toBeNull();
    expect(await emailBrandFor(orgId, "https://example.invalid")).toBeUndefined();
    expect((await GET(new Request("http://x"), { params: Promise.resolve({ org: orgId }) })).status).toBe(404);
    const kept = await stored();
    expect(kept.logoUrl).toBe(PIXEL);
    expect(kept.themeKey).toBe("sunset");

    await setPlan("society", true);
    expect((await clubLookForEvent(eventId)).brand).not.toBeNull();
    expect((await GET(new Request("http://x"), { params: Promise.resolve({ org: orgId }) })).status).toBe(200);
    expect(PIXEL_2).not.toBe(PIXEL);
  });

  it("the resolver and the doors agree in every state", async () => {
    const states: Array<[string, boolean, string]> = [
      ["free", true, ""], ["free", false, ""], ["society", true, ""], ["club", true, ""], ["enterprise", true, ""],
      ["free", true, '{"clubBranding":true}'], ["society", true, '{"clubBranding":false}'],
    ];
    for (const [plan, terms, overrides] of states) {
      await setPlan(plan, terms);
      await setOverrides(overrides);
      expect((await clubLookForEvent(eventId)).branding, `${plan} ${terms} ${overrides}`).toBe(await organizationAllows(orgId, "clubBranding"));
    }
  });
});
