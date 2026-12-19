import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { signedInNow } from "../../../scripts/session-cookie.mjs";

/**
 * CLUB SCOPE INSIDE THE API ROUTES (B52 remainder).
 *
 * `every-route-says-who-may-call-it` proves each `src/app/api/**` route names a gate before its first read of the
 * database. It cannot prove the gate keeps a signed-in member of club A out of club B's rows. This does, against real
 * rows: two throwaway clubs, staff of each, the real `getSession`, and the route handlers called directly.
 *
 * WHICH ROUTES TAKE AN ID, AND HOW EACH IS SCOPED (the full table is in the pull request):
 *  - console-play-status  no id taken; the tournament is the SESSION's, drawn from `accessibleEvents`. The one
 *                         caller-influenced input is the active-event cookie, so it is aimed at club B here.
 *  - logo/[org]           club id from the URL; PUBLIC BY DESIGN (the logo is on every public board). Only the image
 *                         leaves, and an id with no uploaded logo is a 404 that says nothing about the club.
 *  - press-check          event id from the query; answers whether the SIGNED-IN person may open it, and nothing about the event.
 *  - sms/inbound, email-events, stripe/webhook  ids from the body, behind a signature check (nobody signed in).
 *  - cron/*, canary, deploy-window, health      bearer-gated, no id.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/api-routes-club-scope.audit.test.ts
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

const prisma = new PrismaClient();
const TAG = "zz-api-scope";

const { sign } = await import("@/lib/auth");
const playStatus = await import("@/app/api/console-play-status/route");
const logo = await import("@/app/api/logo/[org]/route");
const pressCheck = await import("@/app/api/press-check/route");

// A one-pixel PNG: a valid data URL the logo route will serve.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const A_SINCE = new Date("2031-03-01T08:00:00.000Z");
const B_SINCE = new Date("2032-07-09T15:30:00.000Z");

const club: Record<"a" | "b", { org: string; event: string; user: string }> = {
  a: { org: "", event: "", user: "" },
  b: { org: "", event: "", user: "" },
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organizationMember.deleteMany({ where: { user: { email: { startsWith: TAG } } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeClub(which: "a" | "b", since: Date, logoUrl: string) {
  const org = await prisma.organization.create({ data: { name: `${TAG} club ${which}`, kind: "club", logoUrl } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} open ${which}`,
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${which}-${process.pid}`,
      playSuspendedAt: since,
    },
  });
  const user = await prisma.user.create({
    data: { email: `${TAG}.staff-${which}@example.invalid`, name: `${TAG} staff ${which}`, emailVerifiedAt: new Date() },
  });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: "admin" } });
  club[which] = { org: org.id, event: event.id, user: user.id };
}

beforeAll(async () => {
  await cleanup();
  await makeClub("a", A_SINCE, "");
  await makeClub("b", B_SINCE, PNG);
});

beforeEach(() => jar.clear());

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const signInAs = (which: "a" | "b") => jar.set("ng_session", sign(signedInNow(club[which].user)));
const aimAt = (eventId: string) => jar.set("ng_active_event", sign(eventId));

describe("the console's play-status route keeps one club to its own tournament", () => {
  it("CONTROL: club A's staff are answered with club A's own suspension time", async () => {
    signInAs("a");
    const res = await playStatus.GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, since: A_SINCE.toISOString() });
  });

  it("CONTROL: club B's staff are answered with club B's (so the two answers really differ)", async () => {
    signInAs("b");
    expect(await (await playStatus.GET()).json()).toEqual({ ok: true, since: B_SINCE.toISOString() });
  });

  it("club A's staff, with the active-event cookie aimed at club B's tournament, still get A's answer and none of B's", async () => {
    signInAs("a");
    aimAt(club.b.event);
    const res = await playStatus.GET();
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ ok: true, since: A_SINCE.toISOString() });
    expect(text).not.toContain(B_SINCE.toISOString());
  });

  it("nobody signed in is refused with no timestamp at all", async () => {
    const res = await playStatus.GET();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ ok: false });
  });

  it("a forged cookie naming club B's staff, signed with nothing, is refused", async () => {
    jar.set("ng_session", signedInNow(club.b.user));
    const res = await playStatus.GET();
    expect(res.status).toBe(401);
  });
});

describe("the press-check route tells a person about their own access and nothing about the event", () => {
  const ask = async (event?: string) => {
    const res = await pressCheck.GET(new Request(`http://localhost/api/press-check${event === undefined ? "" : `?event=${event}`}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    return res.json();
  };

  it("CONTROL: club A's staff reach club A's own event", async () => {
    signInAs("a");
    expect(await ask(club.a.event)).toEqual({ signedIn: true, reaches: true });
  });

  it("club B's event and an id that never existed get club A's staff the same answer", async () => {
    signInAs("a");
    const theirs = await ask(club.b.event);
    expect(theirs).toEqual({ signedIn: true, reaches: false });
    expect(await ask(`${TAG}-never-existed`)).toEqual(theirs);
  });

  it("the active-event cookie aimed at club B's event changes nothing", async () => {
    signInAs("a");
    aimAt(club.b.event);
    expect(await ask(club.b.event)).toEqual({ signedIn: true, reaches: false });
  });

  it("nobody signed in, or a forged cookie, is told only that", async () => {
    expect(await ask(club.a.event)).toEqual({ signedIn: false, reaches: false });
    jar.set("ng_session", signedInNow(club.b.user));
    expect(await ask(club.b.event)).toEqual({ signedIn: false, reaches: false });
  });

  it("asked about no event, it answers the session alone", async () => {
    signInAs("a");
    expect(await ask()).toEqual({ signedIn: true, reaches: false });
  });
});

describe("the logo route, public by design, gives a signed-in member of another club nothing but the image", () => {
  const ask = (org: string) => logo.GET(new Request(`http://localhost/api/logo/${org}`), { params: Promise.resolve({ org }) });

  it("CONTROL: club B's uploaded logo is served as an image to anyone, including club A's staff", async () => {
    signInAs("a");
    const res = await ask(club.b.org);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(1, 4).toString()).toBe("PNG");
    // Nothing about the club rides along in a header.
    const headers = [...res.headers.entries()].map(([k, v]) => `${k}:${v}`).join("\n");
    expect(headers).not.toContain(TAG);
    expect(headers).not.toContain(club.b.event);
  });

  it("a club with no uploaded logo is a bare 404 that names no club (club A asked as itself, and as asked-about by B)", async () => {
    for (const who of ["a", "b"] as const) {
      jar.clear();
      signInAs(who);
      const res = await ask(club.a.org);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not found");
    }
  });

  it("an id that is a tournament, not a club, is a bare 404", async () => {
    signInAs("a");
    const res = await ask(club.b.event);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  });
});
