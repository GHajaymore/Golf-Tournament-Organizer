import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A MOVED ROUND TELLS THE FIELD — ACCOUNTS AND GUESTS (J39/J40 PR 2; the test
 * plan's A13, against real rows; proposal P2).
 *
 * The organizer moves a round's day with `setStagePlayedOn`, pressed as the
 * organizer. The send is proved through the real sender (`sendPushTo`) with
 * `web-push` stubbed, never a test-only door:
 *
 *   after launch, a move    one notice per reachable entry, an account and a
 *                           guest's link alike, in the club's words, tag
 *                           `moved-<stageId>`, a tap opens this event; and the
 *                           organizer's confirmation says how many cannot be reached
 *   clearing the day        tells ("no longer on")
 *   a first dating          tells nobody
 *   before launch           tells nobody
 *   the demo club           tells nobody
 *   a sender that throws    still saves the move
 *   the event moved, two    ONE notice naming both, not one each (12 Dec 2026);
 *   rounds with it          a round moved elsewhere meanwhile is in neither
 *
 * Fixtures: `zz-round-moved`, invented names, `@example.invalid`, deleted in `finally`.
 */

const jar = vi.hoisted(() => new Map<string, string>());
const sent = vi.hoisted(() => ({ list: [] as { endpoint: string; body: string }[], fail: false }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => ({ get: () => null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (sub: { endpoint: string }, body: string) => {
      if (sent.fail) throw new Error("push service down");
      sent.list.push({ endpoint: sub.endpoint, body });
      return {};
    },
  },
}));

process.env.VAPID_PUBLIC_KEY = "zz-public";
process.env.VAPID_PRIVATE_KEY = "zz-private";

/** Set: the plan names this round by a day it is no longer on, as when another tab moved it between the read and the write. */
const stale = vi.hoisted(() => ({ label: "" }));
vi.mock("@/lib/domain/event-days", async (original) => {
  const real = await original<typeof import("@/lib/domain/event-days")>();
  return {
    ...real,
    roundsWithTheEvent: (...a: Parameters<typeof real.roundsWithTheEvent>) => {
      const plan = real.roundsWithTheEvent(...a);
      return { ...plan, moves: plan.moves.map((m) => (m.label === stale.label ? { ...m, from: "1999-01-01" as typeof m.from } : m)) };
    },
  };
});

import { createSession } from "@/lib/auth";
import { ensurePass } from "@/lib/services/player-link";
import { openEventPath } from "@/lib/domain/event-address";
import { setStagePlayedOn, setTournamentDates } from "@/app/actions/tournament";

const prisma = new PrismaClient();
const MARK = "zz-round-moved";
const STAFF = `${MARK}-staff@example.invalid`;
const MEMBER = `${MARK}-member@example.invalid`;
const MEMBER_PHONE = `https://push.example.invalid/${MARK}-member`;
const GUEST_PHONE = `https://push.example.invalid/${MARK}-guest`;
const KEYS = { p256dh: "zz-p256dh", auth: "zz-auth" };

let orgId = "";
let eventId = "";
let stageId = "";
let staffUser = "";

/** Two weeks and three weeks from today, as club days (the club is in UTC). */
const dayAhead = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const D1 = dayAhead(14);
const D2 = dayAhead(21);

async function cleanUp() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: MARK } } });
}

const titles = () => sent.list.map((s) => JSON.parse(s.body) as { title: string; tag: string; url: string });

describe("a moved round tells the field", () => {
  beforeAll(async () => {
    await cleanUp();
    const org = await prisma.organization.create({ data: { name: `${MARK} Larkfield`, kind: "club", timeZone: "UTC", country: "GB" }, select: { id: true } });
    orgId = org.id;
    const ev = await prisma.event.create({
      data: {
        name: `${MARK} Autumn Medal`,
        organizationId: orgId,
        status: "live",
        shape: "single",
        format: "stroke",
        dates: "",
        course: "",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${MARK}-${Date.now()}`,
      },
      select: { id: true },
    });
    eventId = ev.id;
    stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" }, select: { id: true } })).id;
    await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } });
    staffUser = (await prisma.user.create({ data: { email: STAFF, name: "Corin Abernethy", password: "x:unusable", emailVerifiedAt: new Date() } })).id;
    await prisma.account.create({ data: { eventId, name: "Corin Abernethy", email: STAFF, role: "admin" } });
    await prisma.player.create({ data: { eventId, name: "Esme Fairholt", email: MEMBER, status: "confirmed", handicap: 10, seed: 1 } });
    const guest = await prisma.player.create({ data: { eventId, name: "Robin Vale", email: "", standing: "guest", status: "confirmed", handicap: 12, seed: 2 }, select: { id: true } });
    await prisma.player.create({ data: { eventId, name: "Alder Pennick", email: "", status: "confirmed", handicap: 14, seed: 3 } });
    const shown = await ensurePass(eventId, guest.id, "Corin Abernethy");
    if (!shown.ok) throw new Error("no link");
    const pass = await prisma.playerPass.findUniqueOrThrow({ where: { playerId: guest.id } });
    await prisma.playerPassPush.create({ data: { passId: pass.id, passVersion: pass.version, endpoint: GUEST_PHONE, ...KEYS } });
    await prisma.pushSubscription.create({ data: { endpoint: MEMBER_PHONE, email: MEMBER, ...KEYS } });
  });

  afterAll(async () => {
    try {
      await cleanUp();
    } finally {
      await prisma.$disconnect();
    }
  });

  beforeEach(async () => {
    jar.clear();
    sent.list.length = 0;
    sent.fail = false;
    expect(await createSession(staffUser)).toBe(true);
    await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
    await prisma.organization.update({ where: { id: orgId }, data: { isDemo: false } });
  });

  it("a first dating tells nobody: nobody planned around a day that was not there", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { playedOn: "" } });
    expect((await setStagePlayedOn(stageId, D1)).ok).toBe(true);
    expect(sent.list).toEqual([]);
  });

  it("after launch, a move tells every reachable entry — the member and the guest's link — in the club's words", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { playedOn: D1 } });
    const res = await setStagePlayedOn(stageId, D2);
    expect(res.ok).toBe(true);
    expect(new Set(sent.list.map((s) => s.endpoint))).toEqual(new Set([MEMBER_PHONE, GUEST_PHONE]));
    for (const t of titles()) {
      expect(t.title).toMatch(/^Round 1 has moved to /);
      expect(t.tag, "a quick correction must replace the first notice").toBe(`moved-${stageId}`);
      expect(t.url, "the tap does not open this event").toBe(openEventPath(eventId));
    }
    // The organizer is told how many could not be reached: the member with no email.
    expect(res.said).toContain("1 player has notices off. Tell them in person.");
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).playedOn).toBe(D2);
  });

  it("clearing the day tells: no longer on it", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { playedOn: D2 } });
    expect((await setStagePlayedOn(stageId, "")).ok).toBe(true);
    expect(titles().map((t) => t.title)).toEqual(expect.arrayContaining([expect.stringMatching(/^Round 1 is no longer on /)]));
  });

  it("before launch, nobody is told", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { status: "draft" } });
    await prisma.stage.update({ where: { id: stageId }, data: { playedOn: D1 } });
    await setStagePlayedOn(stageId, D2);
    expect(sent.list).toEqual([]);
  });

  it("the demo club tells nobody", async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { isDemo: true } });
    await prisma.stage.update({ where: { id: stageId }, data: { playedOn: D1 } });
    await setStagePlayedOn(stageId, D2);
    expect(sent.list).toEqual([]);
  });

  describe("the event moved, and its two rounds with it", () => {
    let second = "";
    beforeEach(async () => {
      stale.label = "";
      second = (await prisma.stage.findFirstOrThrow({ where: { eventId, position: 1 }, select: { id: true } })).id;
      await prisma.event.update({ where: { id: eventId }, data: { startOn: D1, endOn: dayAhead(15) } });
      await prisma.stage.update({ where: { id: stageId }, data: { playedOn: D1 } });
      await prisma.stage.update({ where: { id: second }, data: { playedOn: dayAhead(15) } });
    });

    it("one notice to each phone, naming both, on a tag of its own", async () => {
      const res = await setTournamentDates(D2, dayAhead(22), false);
      expect(res.ok).toBe(true);
      expect(sent.list.map((s) => s.endpoint).sort(), "one press, one notice a phone").toEqual([GUEST_PHONE, MEMBER_PHONE].sort());
      for (const s of sent.list) {
        const words = JSON.parse(s.body) as { title: string; body: string; tag: string };
        expect(words.title).toBe("Your rounds have moved");
        expect(words.body).toMatch(/^Round 1 is now on .+ and Round 2 is now on .+\. · /);
        expect(words.tag).toBe(`moved-${eventId}`);
      }
      expect(res.said).toMatch(/Round 1 is now on .+ and Round 2 is now on .+ 1 player has notices off\. Tell them in person\./);
    });

    it("a round moved in another tab meanwhile keeps its day, and nobody is told it moved", async () => {
      stale.label = "Round 2";
      const res = await setTournamentDates(D2, dayAhead(22), false);
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: second } })).playedOn).toBe(dayAhead(15));
      expect(titles().length).toBe(2);
      for (const t of titles()) expect(t.title).toMatch(/^Round 1 has moved to /);
      expect(res.said).toContain("Round 1 is now on");
      expect(res.said).not.toContain("Round 2");
    });
  });

  it("a push service that fails still saves the move", async () => {
    sent.fail = true;
    await prisma.stage.update({ where: { id: stageId }, data: { playedOn: D1 } });
    expect((await setStagePlayedOn(stageId, D2)).ok).toBe(true);
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).playedOn).toBe(D2);
  });
});
