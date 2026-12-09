import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * THE TOURNAMENT'S TEE POLICY AFTER PLAY (D6), on real rows. `saveTournamentSettings`
 * changed `teePolicy` with no lock while its sibling tee doors (`setEventDefaultTee`,
 * `setFlightTee`, `setPlayerTee`) asked `acrossRoundsRefusal`. Now it asks the same:
 *
 *   - a played round refuses a change of policy, in the rule's words, and writes nothing;
 *   - an event nobody has scored takes the change;
 *   - the same value resent (a screen sends the whole form) saves, played or not.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-tee-policy-change-after-play-is-refused.audit.test.ts
 */

type Session = { email: string; name: string; eventId: string; role: string; viewRole?: string };
const session: { current: Session | null } = { current: null };
vi.mock("@/lib/auth", () => ({ getSession: async () => session.current, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveTournamentSettings } = await import("@/app/actions/settings");
const { acrossRoundsRefusal } = await import("@/lib/services/round-change");

const prisma = new PrismaClient();
const TAG = "zz-d6teepolicy";
const RUN = randomBytes(4).toString("hex");
const ids = { org: "", played: "", fresh: "", stage: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const makeEvent = (organizationId: string, label: string) =>
  prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${label} ${RUN}`,
      status: "live",
      shape: "single",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      capacity: 40,
      shareToken: randomBytes(10).toString("hex"),
      teePolicy: "own",
    },
  });

const policyOf = async (eventId: string) => (await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).teePolicy;
const as = (eventId: string) => {
  session.current = { email: `${TAG}-sec-${RUN}@example.invalid`, name: `${TAG} secretary`, eventId, role: "admin", viewRole: "admin" };
};

beforeAll(async () => {
  await cleanup();
  ids.org = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  const played = await makeEvent(ids.org, "played");
  const fresh = await makeEvent(ids.org, "fresh");
  ids.played = played.id;
  ids.fresh = fresh.id;
  const stage = await prisma.stage.create({
    data: { eventId: played.id, position: 0, holes: 18, scoringBasis: "net", type: "Stroke Play Round", format: "Stroke Play", handicapAllowance: 95 },
  });
  ids.stage = stage.id;
  const player = await prisma.player.create({
    data: { eventId: played.id, name: `${TAG} Ottoline Brack`, email: `${TAG}-p-${RUN}@example.invalid`, handicap: 12.4, handicapType: "18", seed: 1, status: "confirmed" },
  });
  await prisma.scorecard.create({
    data: { eventId: played.id, stageId: stage.id, playerId: player.id, strokes: JSON.stringify(new Array(18).fill(5)), status: "entered" },
  });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a tournament's tee policy after play (D6)", () => {
  it("a played round refuses a change of policy, in the rule's words, and writes nothing", async () => {
    as(ids.played);
    const words = await acrossRoundsRefusal(ids.played, { kind: "field-tees" });
    expect(words, "the fixture must be a played round, or this proves nothing").toBeTruthy();
    expect(await saveTournamentSettings({ teePolicy: "one" })).toEqual({ ok: false, error: words });
    expect(await policyOf(ids.played)).toBe("own");
  });

  it("the same value resent saves, even after play", async () => {
    as(ids.played);
    expect(await saveTournamentSettings({ teePolicy: "own", voiceEntry: true })).toEqual({ ok: true });
    const row = await prisma.event.findUniqueOrThrow({ where: { id: ids.played } });
    expect(row.teePolicy).toBe("own");
    expect(row.voiceEntry).toBe(true);
  });

  it("an event nobody has scored takes the change", async () => {
    as(ids.fresh);
    expect(await acrossRoundsRefusal(ids.fresh, { kind: "field-tees" })).toBeNull();
    expect(await saveTournamentSettings({ teePolicy: "one" })).toEqual({ ok: true });
    expect(await policyOf(ids.fresh)).toBe("one");
  });
});
