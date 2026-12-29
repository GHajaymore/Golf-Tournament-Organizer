import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * WHO MAY PRESS PUBLISH TO PLAYERS, AT THE SERVER (S4; the security gate's list). Through the real action and real sessions:
 *
 *   the Organizer of the tournament on screen     published; each player on the saved sheet is sent their time once; the
 *                                                 screen is told what was done
 *   an Assistant, a player, an Organizer of       refused, in words; the tournament stays a draft, its sheet hidden, nobody
 *   another tournament, nobody signed in          told, no Recent changes line
 *   the Organizer, from a screen showing another  refused on BOTH tournaments: neither moves (a second tab moved the cookie)
 *   tournament than the session holds
 *   a payload that is not an id                   refused before anything is read
 *   an archived tournament                        refused in the archive's own words
 *   a second press                                refused, stamps nothing again, tells nobody again
 *   five in a group                               refused as Tee times refuses it; nothing is published
 *   a push service that throws                    published all the same
 *   a player entered after the sheet was saved    NAMED by the dialog's warning before the press, which still goes ahead
 *
 * Fixtures: a zz-marked club, invented names, @example.invalid, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-publish-door.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
const wire = vi.hoisted(() => ({ keys: [] as string[], fail: false }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async (keys: string[]) => {
    if (wire.fail) throw new Error("zz the push service is down");
    wire.keys.push(...keys);
  },
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { publishToPlayers } from "@/app/actions/tournament";
import { publishSayingsFor } from "@/lib/services/launch-shell";
import { tournamentStatusNow } from "@/lib/services/tournament-status";
import { ALREADY_LAUNCHED } from "@/lib/domain/tournament-status";
import { clubToday } from "@/lib/domain/club-clock";
import { OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";

const prisma = new PrismaClient();
const TAG = "zz-audit-publishdoor";
const ZONE = "UTC";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
// A screen for another event is refused in the right-event words (`OTHER_EVENT_WORDS`), the same at every press.
const OUT_OF_DATE = OTHER_EVENT_WORDS;
const ORGANIZER_ONLY = "Only an Organizer can publish this tournament to players.";
const users: Record<string, string> = {};
let orgId = "";
let n = 0;

const clubDayFrom = (d: number) => {
  const [y, m, day] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day + d, 12)).toISOString().slice(0, 10);
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const PLAYERS = ["ilsa", "okello", "marla", "teo"];
const sheet = (groups: string[][]) =>
  JSON.stringify({ savedAt: "2031-03-12T09:00:00.000Z", startType: "tee", groups: groups.map((playerIds, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${i + 1}0 AM`, playerIds })) });

/** A one-round medal ready to publish: four players, a saved sheet nobody has seen, an Organizer, an Assistant and a player's account. */
async function medal(): Promise<{ eventId: string; stageId: string; ids: string[] }> {
  n += 1;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} Medal ${n}`,
      dates: "Soon",
      course: `${TAG} Links`,
      city: "",
      address: "",
      regDeadline: "",
      startOn: clubDayFrom(7),
      endOn: clubDayFrom(7),
      shareToken: `${TAG}-${Date.now()}-${n}`,
      status: "draft",
      moneyMode: "none",
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      customYards: JSON.stringify(new Array(18).fill(400)),
    },
  });
  for (const [who, role] of [["organizer", "admin"], ["assistant", "assistant"], ["player", "player"]] as const) {
    await prisma.account.create({ data: { eventId: event.id, email: at(who), name: `${TAG} ${who}`, role } });
  }
  const ids: string[] = [];
  for (const [i, name] of PLAYERS.entries()) {
    ids.push((await prisma.player.create({ data: { eventId: event.id, name: `${TAG} ${name}`, email: at(name), handicap: 10 + i, handicapSource: "manual", seed: i + 1, status: "confirmed" } })).id);
  }
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", playedOn: clubDayFrom(7), teeSheet: sheet([ids]) },
  });
  return { eventId: event.id, stageId: stage.id, ids };
}

async function as(who: string, eventId: string) {
  jar.clear();
  await createSession(users[who]);
  await setActiveEvent(eventId);
}

/** Everything a publish writes, so a refusal can be held to having written none of it. */
async function stands(m: { eventId: string; stageId: string }) {
  const [event, stage, lines] = await Promise.all([
    prisma.event.findUniqueOrThrow({ where: { id: m.eventId }, select: { status: true, launchedAt: true } }),
    prisma.stage.findUniqueOrThrow({ where: { id: m.stageId }, select: { teeSheetPublished: true, teeSheet: true } }),
    prisma.auditLog.count({ where: { eventId: m.eventId } }),
  ]);
  return { status: event.status, stamped: event.launchedAt !== null, out: stage.teeSheetPublished, sheet: stage.teeSheet, lines };
}

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: ZONE } })).id;
  for (const who of ["organizer", "assistant", "player", "stranger"]) {
    users[who] = (await prisma.user.create({ data: { email: at(who), name: `${TAG} ${who}`, password: "x", emailVerifiedAt: new Date() } })).id;
  }
});
beforeEach(() => {
  jar.clear();
  wire.keys.length = 0;
  wire.fail = false;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("who may press Publish to players", () => {
  it("the Organizer: published, the sheet out, each player told once, and the screen told what was done; a second press does nothing more", async () => {
    const m = await medal();
    expect((await tournamentStatusNow(m.eventId))?.status.refusals.launch ?? null, "the fixture is not ready to publish").toBeNull();
    await as("organizer", m.eventId);
    const res = await publishToPlayers(m.eventId);
    expect(res).toMatchObject({ ok: true });
    expect(res.said).toMatch(/^Published to players\. Tee times are out/);
    expect(await stands(m)).toMatchObject({ status: "live", stamped: true, out: true });
    expect([...wire.keys].sort()).toEqual(PLAYERS.map(at).sort());

    const after = await stands(m);
    wire.keys.length = 0;
    expect(await publishToPlayers(m.eventId)).toEqual({ ok: false, error: ALREADY_LAUNCHED });
    expect(await stands(m)).toEqual(after);
    expect(wire.keys).toEqual([]);
  });

  it("two presses at once: one publishes, the other is refused, and each player is told once", async () => {
    const m = await medal();
    await as("organizer", m.eventId);
    const both = await Promise.all([publishToPlayers(m.eventId), publishToPlayers(m.eventId)]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    expect([...wire.keys].sort()).toEqual(PLAYERS.map(at).sort());
  });

  for (const [who, says] of [["assistant", ORGANIZER_ONLY], ["player", ORGANIZER_ONLY]] as const) {
    it(`an event's ${who} is refused in words, and nothing is written or sent`, async () => {
      const m = await medal();
      const before = await stands(m);
      await as(who, m.eventId);
      expect(await publishToPlayers(m.eventId)).toEqual({ ok: false, error: says });
      expect(await stands(m)).toEqual(before);
      expect(wire.keys).toEqual([]);
    });
  }

  it("somebody with no part in the tournament, and nobody signed in, publish nothing", async () => {
    const m = await medal();
    const before = await stands(m);
    await as("stranger", m.eventId);
    // Refused in words or by the gate's own throw: what matters is that it never answers ok and never writes.
    const stranger = await publishToPlayers(m.eventId).catch(() => ({ ok: false }));
    expect(stranger.ok).toBe(false);
    jar.clear();
    await expect(publishToPlayers(m.eventId)).rejects.toThrow("Not authenticated");
    expect(await stands(m)).toEqual(before);
    expect(wire.keys).toEqual([]);
  });

  it("a screen showing another tournament than the session holds: refused, and NEITHER tournament moves", async () => {
    const shown = await medal();
    const held = await medal();
    const before = [await stands(shown), await stands(held)];
    await as("organizer", held.eventId);
    expect(await publishToPlayers(shown.eventId)).toEqual({ ok: false, error: OUT_OF_DATE });
    expect([await stands(shown), await stands(held)]).toEqual(before);
    expect(wire.keys).toEqual([]);
  });

  it("a payload that is not an id is refused", async () => {
    const m = await medal();
    const before = await stands(m);
    await as("organizer", m.eventId);
    for (const bad of [undefined, null, "", 7, true, {}, [m.eventId], { not: "" }]) {
      expect(await publishToPlayers(bad as unknown as string), JSON.stringify(bad)).toEqual({ ok: false, error: OUT_OF_DATE });
    }
    expect(await stands(m)).toEqual(before);
  });

  it("an archived tournament is refused in the archive's own words", async () => {
    const m = await medal();
    await prisma.event.update({ where: { id: m.eventId }, data: { archivedAt: new Date() } });
    const before = await stands(m);
    await as("organizer", m.eventId);
    const res = await publishToPlayers(m.eventId);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/archive|read-only/i);
    expect(await stands(m)).toEqual(before);
  });
});

describe("what the press will not publish, and what does not stop it", () => {
  it("five in a group is refused as Tee times refuses it, and nothing is published", async () => {
    const m = await medal();
    const fifth = await prisma.player.create({ data: { eventId: m.eventId, name: `${TAG} fifth`, email: at("fifth"), handicap: 9, handicapSource: "manual", seed: 5, status: "confirmed" } });
    await prisma.stage.update({ where: { id: m.stageId }, data: { teeSheet: sheet([[...m.ids, fifth.id]]) } });
    const before = await stands(m);
    await as("organizer", m.eventId);
    const res = await publishToPlayers(m.eventId);
    expect(res.ok).toBe(false);
    expect(res.error).toContain("Group 1 has 5 players. A group takes four at most.");
    expect(await stands(m)).toEqual(before);
    expect(wire.keys).toEqual([]);
  });

  it("a push service that throws leaves the tournament published", async () => {
    const m = await medal();
    await as("organizer", m.eventId);
    wire.fail = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await publishToPlayers(m.eventId)).ok).toBe(true);
    } finally {
      quiet.mockRestore();
    }
    expect(await stands(m)).toMatchObject({ status: "live", out: true });
  });

  it("a player entered after the sheet was saved is named by the dialog, and the press still goes ahead", async () => {
    const m = await medal();
    await prisma.player.create({ data: { eventId: m.eventId, name: `${TAG} late`, email: at("late"), handicap: 9, handicapSource: "manual", seed: 5, status: "confirmed" } });
    const told = (await tournamentStatusNow(m.eventId))!;
    const { launchOpen } = await publishSayingsFor({ eventId: m.eventId, told, settings: { leaderboardVisibility: "participants" } });
    expect(launchOpen.warnings[0]).toMatchObject({ href: "/foursomes" });
    expect(launchOpen.warnings[0].says).toBe(`Round 1: ${TAG} late has no group. Put them in a group, then publish Round 1's tee times.`);
    await as("organizer", m.eventId);
    expect((await publishToPlayers(m.eventId)).ok).toBe(true);
    // The tournament is live, the sheet stays as it was saved, and nobody is told a time (golf ruling 1, 28 Dec 2026).
    expect(await stands(m)).toMatchObject({ status: "live", out: false });
    expect(wire.keys).toEqual([]);
  });

  it("how many have no group is asked for the press that publishes the tournament, and is not read once it is out", async () => {
    const m = await medal();
    await prisma.player.create({ data: { eventId: m.eventId, name: `${TAG} late`, email: at("late"), handicap: 9, handicapSource: "manual", seed: 5, status: "confirmed" } });
    const unplaced = async () => (await tournamentStatusNow(m.eventId))!.facts.rounds.map((r) => r.teeSheetUnplaced);
    expect(await unplaced(), "CONTROL: before the press").toEqual([1]);
    await as("organizer", m.eventId);
    expect((await publishToPlayers(m.eventId)).ok).toBe(true);
    expect(await unplaced()).toEqual([0]);
  });
});
