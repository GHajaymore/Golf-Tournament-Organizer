import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * PUBLISH TO PLAYERS, THE SERVICE, AGAINST REAL ROWS (S4 slice 1; the Principal Engineer's design, sections 4 and 7).
 *
 * This presses the SERVICE; its one caller, the Organizer's door, is held in `the-publish-door.audit.test.ts`. The send is proved through the real sender (`sendPushTo`) with `web-push`
 * stubbed at the wire, never a test-only door. What is held:
 *
 *   the press         status draft -> live, `launchedAt` the instant passed in; BOTH saved sheets published, the bare
 *                     round not; each player on each sheet sent "Your tee time is set" once; staff keep their roles;
 *                     one Recent changes line
 *   what it sends     opens `/me`, and carries no round code, share token, sign-up token or code, and no link at all
 *   a second press    refused in the machine's words; writes nothing (the stamp, the trail) and sends nothing
 *   a stale press     one that read the tournament BEFORE the first press wrote (the race, replayed deterministically by
 *                     handing the service that earlier reading): the conditional write refuses it; nothing written,
 *                     nothing sent. This is the case only the conditional `where` holds.
 *   a sheet moved     the same earlier reading, with Round 1 published from Tee times and Round 2's sheet cleared after
 *                     it: the press goes live but publishes neither and tells nobody. Only the per-sheet conditional
 *                     writes (`teeSheetPublished: false`, a sheet saved) hold this.
 *   a team cup        published; the session's lineup stays unpublished (`lineupHidden`), announced by its own press
 *   the demo club     published (the club's own act), and NOBODY is messaged: `sendPushTo` refuses it at the wire
 *                     (`demoRefusesMessage`). CONTROL in the same test: a real club's identical press is sent.
 *
 * Fixtures: `zz-audit-publish` clubs, invented names, `@example.invalid`, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/publish-to-players.audit.test.ts
 */

const wire = vi.hoisted(() => {
  process.env.VAPID_PUBLIC_KEY = "zz-audit-publish-public";
  process.env.VAPID_PRIVATE_KEY = "zz-audit-publish-private";
  return { sent: [] as { endpoint: string; body: string }[] };
});
/** A reading of the tournament taken earlier, handed to the service in place of a fresh one: the race, replayed. */
const stale = vi.hoisted(() => ({ answer: null as unknown }));

vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (sub: { endpoint: string }, body: string) => {
      wire.sent.push({ endpoint: sub.endpoint, body });
      return {};
    },
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("@/lib/services/tournament-status", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/services/tournament-status")>();
  return {
    ...real,
    tournamentStatusNow: async (eventId: string) => (stale.answer ?? (await real.tournamentStatusNow(eventId))) as Awaited<ReturnType<typeof real.tournamentStatusNow>>,
  };
});

import { publishToPlayersNow, ALREADY_PUBLISHED } from "@/lib/services/publish-to-players";
import { tournamentStatusNow } from "@/lib/services/tournament-status";
import { ALREADY_LAUNCHED } from "@/lib/domain/tournament-status";
import { lineupHidden } from "@/lib/domain/cup-lineup";
import { clubToday } from "@/lib/domain/club-clock";
import { openEventPath } from "@/lib/domain/event-address";

const prisma = new PrismaClient();
const TAG = "zz-audit-publish";
const ZONE = "UTC";
const KEYS = { p256dh: "zz-p256dh", auth: "zz-auth" };
const AT = new Date("2031-03-12T09:00:00Z");
const LATER = new Date("2031-03-12T09:05:00Z");

const clubDayFrom = (n: number) => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
};

let realOrg = "";
let demoOrg = "";

async function cleanup() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { OR: [{ organizationId: { in: ids } }, { name: { startsWith: TAG } }] } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: TAG } } });
}

/** A saved sheet: two groups of two, off the 1st. */
function sheetOf(playerIds: string[], first: string, second: string): string {
  return JSON.stringify({
    savedAt: AT.toISOString(),
    startType: "tee",
    groups: [
      { name: "Group 1", startHole: 1, time: first, playerIds: playerIds.slice(0, 2) },
      { name: "Group 2", startHole: 1, time: second, playerIds: playerIds.slice(2, 4) },
    ],
  });
}

interface Built {
  eventId: string;
  shareToken: string;
  registrationToken: string;
  registrationCode: string;
  accessCode: string;
  stages: { r1: string; r2: string; bare: string };
  playerIds: string[];
  endpoints: string[];
}

/**
 * A stroke medal ready to publish: three rounds (two with a saved, unpublished sheet; one with none), four confirmed
 * players each with a phone that allowed notifications, an Organizer and an Assistant.
 */
async function medal(orgId: string, who: string): Promise<Built> {
  const stamp = `${who}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const shareToken = `${TAG}-share-${stamp}`;
  const registrationToken = `${TAG}-reg-${stamp}`;
  const registrationCode = `ZZ${Math.floor(Math.random() * 1e6)}`;
  const accessCode = `ZZRC${Math.floor(Math.random() * 1e6)}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${who} Spring Medal`,
      dates: "Soon",
      course: `${TAG} Links`,
      city: "",
      address: "",
      regDeadline: "",
      startOn: clubDayFrom(7),
      endOn: clubDayFrom(9),
      shareToken,
      registrationToken,
      registrationCode,
      status: "draft",
      moneyMode: "none",
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      customYards: JSON.stringify(new Array(18).fill(400)),
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email: `${TAG}.${who}.admin@example.invalid`, name: `${TAG} Organizer`, role: "admin" } });
  await prisma.account.create({ data: { eventId: event.id, email: `${TAG}.${who}.assistant@example.invalid`, name: `${TAG} Assistant`, role: "assistant" } });
  const playerIds: string[] = [];
  const endpoints: string[] = [];
  for (const [i, name] of ["Ilsa Brenrock", "Okello Farrow", "Marla Quince", "Teo Varga"].entries()) {
    const email = `${TAG}.${who}.p${i}@example.invalid`;
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${name}`, email, handicap: 10 + i, handicapSource: "manual", seed: i + 1, status: "confirmed" },
    });
    playerIds.push(p.id);
    const endpoint = `https://push.example.invalid/${TAG}-${stamp}-p${i}`;
    await prisma.pushSubscription.create({ data: { endpoint, email, ...KEYS } });
    endpoints.push(endpoint);
  }
  const stage = (position: number, teeSheet: string, extra: Record<string, unknown> = {}) =>
    prisma.stage.create({
      data: { eventId: event.id, position, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", playedOn: clubDayFrom(7 + position), teeSheet, ...extra },
    });
  const r1 = await stage(0, sheetOf(playerIds, "8:10 AM", "8:20 AM"), { accessCode });
  const r2 = await stage(1, sheetOf(playerIds, "9:10 AM", "9:20 AM"));
  const bare = await stage(2, "");
  return { eventId: event.id, shareToken, registrationToken, registrationCode, accessCode, stages: { r1: r1.id, r2: r2.id, bare: bare.id }, playerIds, endpoints };
}

const published = async (stageId: string) => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).teeSheetPublished;
const trail = (eventId: string) => prisma.auditLog.count({ where: { eventId, action: "tournament-launched" } });
const sentTo = (b: Built) => wire.sent.filter((s) => b.endpoints.includes(s.endpoint));

beforeAll(async () => {
  await cleanup();
  realOrg = (await prisma.organization.create({ data: { name: `${TAG} Larkfield`, kind: "club", timeZone: ZONE } })).id;
  demoOrg = (await prisma.organization.create({ data: { name: `${TAG} demo Quarrymoor`, kind: "club", timeZone: ZONE, isDemo: true } })).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

beforeEach(() => {
  wire.sent.length = 0;
  stale.answer = null;
});

describe("publish to players, the service", () => {
  let built: Built;

  it("the press: goes live, publishes both saved sheets and not the bare round, and tells each player once per sheet", async () => {
    built = await medal(realOrg, "real");
    const before = await tournamentStatusNow(built.eventId);
    expect(before?.status.refusals.launch ?? null, "the fixture is not ready to publish").toBeNull();
    expect(await published(built.stages.r1)).toBe(false);

    expect(await publishToPlayersNow(built.eventId, AT)).toEqual({
      ok: true,
      published: ["Round 1", "Round 2"],
      said: "Published to players. Tee times are out for Round 1 and Round 2.",
    });

    const event = await prisma.event.findUniqueOrThrow({ where: { id: built.eventId } });
    expect(event.status).toBe("live");
    expect(event.launchedAt?.toISOString()).toBe(AT.toISOString());
    expect(await published(built.stages.r1), "Round 1's saved sheet was not published").toBe(true);
    expect(await published(built.stages.r2), "Round 2's saved sheet was not published").toBe(true);
    expect(await published(built.stages.bare), "a round with no sheet was marked published").toBe(false);

    // The grant never demotes staff.
    const roles = await prisma.account.findMany({ where: { eventId: built.eventId }, select: { role: true }, orderBy: { role: "asc" } });
    expect(roles.map((r) => r.role)).toEqual(["admin", "assistant"]);

    // Four players on each of two sheets: eight notices, each phone twice (once per round), every one a first notice.
    const sent = sentTo(built);
    expect(sent).toHaveLength(8);
    for (const endpoint of built.endpoints) expect(sent.filter((s) => s.endpoint === endpoint), endpoint).toHaveLength(2);
    const bodies = sent.map((s) => JSON.parse(s.body) as { title: string; body: string; url: string; tag: string });
    expect(new Set(bodies.map((b) => b.title))).toEqual(new Set(["Your tee time is set"]));
    expect(new Set(bodies.map((b) => b.tag))).toEqual(new Set([`tee-${built.stages.r1}`, `tee-${built.stages.r2}`]));
    expect(bodies.some((b) => b.body.startsWith("Round 1 · 8:10 AM"))).toBe(true);
    expect(bodies.some((b) => b.body.startsWith("Round 2 · 9:20 AM"))).toBe(true);

    // What it sends opens this event and carries no code, token or link of any kind.
    for (const s of sent) {
      expect((JSON.parse(s.body) as { url: string }).url).toBe(openEventPath(built.eventId));
      for (const secret of [built.shareToken, built.registrationToken, built.registrationCode, built.accessCode]) {
        expect(s.body.includes(secret), `a notice carried ${secret}`).toBe(false);
      }
      expect(s.body, "a notice carried a link").not.toMatch(/:\/\/|\/play|\/register|\/live|\/sign|\/claim|token|code=/i);
    }

    expect(await trail(built.eventId), "the press wrote no Recent changes line, or more than one").toBe(1);
  });

  it("a second press is refused in the machine's words, writes nothing and sends nothing", async () => {
    expect(await publishToPlayersNow(built.eventId, LATER)).toEqual({ ok: false, error: ALREADY_LAUNCHED });
    const event = await prisma.event.findUniqueOrThrow({ where: { id: built.eventId } });
    expect(event.launchedAt?.toISOString(), "the second press re-stamped the launch").toBe(AT.toISOString());
    expect(await trail(built.eventId), "the second press wrote a second line").toBe(1);
    expect(sentTo(built), "the second press sent a notice").toHaveLength(0);
  });

  it("a press that read the tournament before the first one wrote: the conditional write refuses it; nothing written, nothing sent", async () => {
    const raced = await medal(realOrg, "race");
    const earlier = await tournamentStatusNow(raced.eventId);
    expect(earlier?.status.refusals.launch ?? null).toBeNull();

    expect((await publishToPlayersNow(raced.eventId, AT)).ok).toBe(true);
    expect(sentTo(raced)).toHaveLength(8);
    wire.sent.length = 0;

    // The second press, holding the reading from before the first press wrote (draft, both sheets unpublished).
    stale.answer = earlier;
    expect(await publishToPlayersNow(raced.eventId, LATER)).toEqual({ ok: false, error: ALREADY_PUBLISHED });
    stale.answer = null;

    const event = await prisma.event.findUniqueOrThrow({ where: { id: raced.eventId } });
    expect(event.launchedAt?.toISOString(), "the stale press re-stamped the launch").toBe(AT.toISOString());
    expect(await trail(raced.eventId), "the stale press wrote a second line").toBe(1);
    expect(sentTo(raced), "the stale press sent notices").toHaveLength(0);
  });

  it("a sheet moved under the press (published from Tee times, or cleared, after the reading): not published again, nobody told", async () => {
    const moved = await medal(realOrg, "moved");
    const earlier = await tournamentStatusNow(moved.eventId);
    expect(earlier?.status.refusals.launch ?? null).toBeNull();

    // Between the reading and the write, as Tee times would: Round 1 is published from its own toggle (its players were
    // told then), and Round 2's saved sheet is cleared.
    await prisma.stage.update({ where: { id: moved.stages.r1 }, data: { teeSheetPublished: true } });
    await prisma.stage.update({ where: { id: moved.stages.r2 }, data: { teeSheet: "" } });

    stale.answer = earlier;
    expect(await publishToPlayersNow(moved.eventId, AT)).toEqual({ ok: true, published: [], said: "Published to players. Tee times were already out." });
    stale.answer = null;

    expect((await prisma.event.findUniqueOrThrow({ where: { id: moved.eventId } })).status).toBe("live");
    expect(await published(moved.stages.r2), "a round whose sheet was cleared was marked published").toBe(false);
    expect(sentTo(moved), "a sheet already out, or gone, was announced").toHaveLength(0);
  });

  it("a team cup: published, and the session's lineup stays unpublished", async () => {
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const event = await prisma.event.create({
      data: {
        organizationId: realOrg,
        name: `${TAG} cup Autumn Cup`,
        dates: "Soon",
        course: `${TAG} Links`,
        city: "",
        address: "",
        regDeadline: "",
        startOn: clubDayFrom(7),
        endOn: clubDayFrom(7),
        shareToken: `${TAG}-cup-${stamp}`,
        status: "draft",
        moneyMode: "none",
        customPars: JSON.stringify(new Array(18).fill(4)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        customYards: JSON.stringify(new Array(18).fill(400)),
      },
    });
    const session = await prisma.stage.create({
      data: { eventId: event.id, position: 0, type: "Team Session", format: "Match Play", holes: 18, description: "Singles", playedOn: clubDayFrom(7) },
    });
    const blues = await prisma.group.create({ data: { eventId: event.id, name: "Blues", position: 0 } });
    const whites = await prisma.group.create({ data: { eventId: event.id, name: "Whites", position: 1 } });
    const ids: string[] = [];
    for (const [i, name] of ["Ansel Corrow", "Bryn Tolley", "Cass Imber", "Dov Halloran"].entries()) {
      const p = await prisma.player.create({
        data: { eventId: event.id, name: `${TAG} ${name}`, email: `${TAG}.cup.p${i}@example.invalid`, seed: i + 1, status: "confirmed", groupId: i % 2 === 0 ? blues.id : whites.id },
      });
      ids.push(p.id);
    }
    // The captains' draft pairing for the session, on its carrier as `addCupMatch` writes it: not announced.
    const carrier = await prisma.group.create({ data: { eventId: event.id, name: "Match Play — cup session", position: 2, stageId: session.id, isCarrier: true } });
    await prisma.match.create({ data: { eventId: event.id, stageId: session.id, groupId: carrier.id, round: 1, playerAId: ids[0], playerBId: ids[1] } });

    const before = await tournamentStatusNow(event.id);
    expect(before?.status.refusals.launch ?? null, "the cup fixture is not ready to publish").toBeNull();
    expect((await publishToPlayersNow(event.id, AT)).ok).toBe(true);

    expect((await prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status).toBe("live");
    const after = await prisma.stage.findUniqueOrThrow({ where: { id: session.id } });
    expect(after.lineupPublished, "publishing the tournament announced the session's lineup").toBe(false);
    expect(lineupHidden(after), "the lineup reads as announced").toBe(true);
  });

  it("the demo club: published, and messaged by nobody; CONTROL: a real club's identical press is sent", async () => {
    const demo = await medal(demoOrg, "demo");
    expect(await publishToPlayersNow(demo.eventId, AT)).toMatchObject({ ok: true, published: ["Round 1", "Round 2"] });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: demo.eventId } })).status).toBe("live");
    expect(await published(demo.stages.r1)).toBe(true);
    expect(sentTo(demo), "the demo club's publish messaged somebody").toHaveLength(0);

    const control = await medal(realOrg, "control");
    expect((await publishToPlayersNow(control.eventId, AT)).ok).toBe(true);
    expect(sentTo(control), "CONTROL: a real club's publish sent nothing, so the demo's silence proves nothing").toHaveLength(8);
  });
});
