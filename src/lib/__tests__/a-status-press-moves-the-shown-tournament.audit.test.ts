import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A STATUS PRESS MOVES THE TOURNAMENT ON SCREEN, OR NOTHING (F2, QA's design review of S4, 8 Dec).
 *
 * `setEventStatus` — Complete and Reopen on the dashboard — acted on whatever tournament the session's
 * active-event cookie named. An organizer with two tabs, one showing completed X and the other switched to Y,
 * pressed Reopen in the first and reopened Y: a tournament they were not looking at, its boards no longer Final.
 * Complete the same way closes the other tournament's open rounds and, on Par, starts its deletion clock. And
 * "live" on a tournament setting up LAUNCHED it through this door, around the dashboard's Launch press.
 *
 * Now each press says which tournament its screen shows and is refused, in the stale-screen words that name
 * nothing, unless that is the session's own; and "live" on a draft is refused here and pointed at Launch.
 *
 * The cookie is real (the session is read as production reads it). One throwaway club, two tournaments the
 * caller is Organizer of; a third the caller is only an Assistant on.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-status-press-moves-the-shown-tournament.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({ redirect: () => {} }));

import { sign } from "@/lib/auth";
import { sessionValue } from "@/lib/domain/session-token";
import { OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";
import { setEventStatus, publishToPlayers } from "@/app/actions/tournament";
import { completeAnyway } from "./complete-anyway";

const prisma = new PrismaClient();
const MARK = `zz-f2-status-${process.pid}`;
const at = (who: string) => `${MARK}-${who}@example.invalid`;
const STALE_WORDS = OTHER_EVENT_WORDS;
const NOT_ORGANIZER = "Only an Organizer can complete or reopen this tournament.";
const LAUNCH_HAS_ITS_OWN_PRESS = "Use “Publish to players” to publish this tournament.";

let orgId = "";
let callerId = "";

const cookiesNaming = (eventId: string) => {
  jar.clear();
  jar.set("ng_session", sign(sessionValue(callerId)));
  jar.set("ng_active_event", sign(eventId));
};

/** A tournament in this club at `status`, the caller on it as `role`; `ready` makes a draft launchable. */
async function tournament(name: string, status: string, role: "admin" | "assistant" = "admin", ready = false) {
  const id = (
    await prisma.event.create({
      data: {
        organizationId: orgId, name: `${MARK} ${name}`, status, dates: ready ? "Saturday" : "", course: "", city: "", address: "",
        regDeadline: "", shareToken: `${MARK}-${name}`, completedAt: status === "completed" ? new Date() : null,
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId: id, email: at("caller"), name: "Zz Caller", role } });
  if (ready) {
    // Match play needs no course card: the launch gate asks only for a round, two in the field and a date.
    await prisma.stage.create({ data: { eventId: id, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18 } });
    for (let i = 0; i < 2; i += 1) {
      await prisma.player.create({ data: { eventId: id, name: `Zz Player ${i + 1}`, email: at(`p${i}-${name}`), handicap: 10, seed: i + 1, status: "confirmed" } });
    }
  }
  return id;
}

/** Everything a status move writes: the status, its stamps, and the trail. */
const stateOf = async (id: string) => ({
  ...(await prisma.event.findUniqueOrThrow({ where: { id }, select: { status: true, completedAt: true, launchedAt: true, closesAt: true } })),
  trail: await prisma.auditLog.count({ where: { eventId: id } }),
});

beforeAll(async () => {
  orgId = (await prisma.organization.create({ data: { name: `${MARK} Club`, kind: "club" } })).id;
  callerId = (await prisma.user.create({ data: { email: at("caller"), name: "Zz Caller", emailVerifiedAt: new Date() } })).id;
});

afterAll(async () => {
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("a status press from a stale tab", () => {
  it("Reopen pressed on completed X while the cookie names completed Y is refused, and NEITHER tournament changes", async () => {
    const x = await tournament("stale-x", "completed");
    const y = await tournament("stale-y", "completed");
    // The other tab switched tournament: the cookie now names Y, the screen still shows X.
    cookiesNaming(y);
    const before = { x: await stateOf(x), y: await stateOf(y) };

    expect(await setEventStatus(x, "live"), "a stale Reopen was answered").toEqual({ ok: false, error: STALE_WORDS });
    expect(await completeAnyway((yes) => setEventStatus(x, "completed", true, yes)), "a stale Complete was answered").toEqual({ ok: false, error: STALE_WORDS });

    expect(await stateOf(x), "X, the tournament on screen, changed").toEqual(before.x);
    expect(await stateOf(y), "Y, the tournament the screen did NOT show, changed").toEqual(before.y);
  });

  it("a missing or non-string shown id is refused the same way, and the words name no id, club or tournament", async () => {
    const y = await tournament("bad-ids-y", "completed");
    cookiesNaming(y);
    const before = await stateOf(y);
    for (const bad of ["", undefined, null, 7, { id: y }] as unknown as string[]) {
      expect(await setEventStatus(bad, "live"), JSON.stringify(bad ?? null)).toEqual({ ok: false, error: STALE_WORDS });
    }
    expect(await stateOf(y)).toEqual(before);
    for (const words of [STALE_WORDS, NOT_ORGANIZER, LAUNCH_HAS_ITS_OWN_PRESS]) {
      expect(words).not.toContain(y);
      expect(words).not.toContain(MARK);
    }
  });

  it("an Assistant on the tournament on screen is refused in words, and nothing is written", async () => {
    const d = await tournament("assistant-d", "completed", "assistant");
    cookiesNaming(d);
    const before = await stateOf(d);
    expect(await setEventStatus(d, "live")).toEqual({ ok: false, error: NOT_ORGANIZER });
    expect(await stateOf(d)).toEqual(before);
  });
});

describe("launching has one door", () => {
  it("'live' on a draft that COULD be launched is refused at the status door, pointing at Launch; nothing is written", async () => {
    const c = await tournament("draft-c", "draft", "admin", true);
    cookiesNaming(c);
    const before = await stateOf(c);
    expect(await setEventStatus(c, "live")).toEqual({ ok: false, error: LAUNCH_HAS_ITS_OWN_PRESS });
    expect(await stateOf(c), "the status door launched the draft").toEqual(before);
    // CONTROL: the draft really could be launched, through its one door.
    expect(await publishToPlayers(c)).toMatchObject({ ok: true });
    expect((await stateOf(c)).status).toBe("live");
  });
});

describe("CONTROL: the press on the tournament on screen still works", () => {
  it("Reopen on completed X with the cookie on X reopens X, and only X", async () => {
    const x = await tournament("own-x", "completed");
    const y = await tournament("own-y", "completed");
    cookiesNaming(x);
    const yBefore = await stateOf(y);
    expect(await setEventStatus(x, "live")).toEqual({ ok: true });
    const after = await stateOf(x);
    expect(after.status).toBe("live");
    expect(after.completedAt).toBeNull();
    expect(await prisma.auditLog.count({ where: { eventId: x, action: "tournament-reopened" } })).toBe(1);
    expect(await stateOf(y)).toEqual(yBefore);
  });
});
