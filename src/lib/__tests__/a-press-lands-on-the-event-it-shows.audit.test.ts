import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PRESS LANDS ON THE EVENT ITS SCREEN SHOWS, OR ON NONE (12 Dec 2026, the break hunt's group B, attempts 34 and 49).
 *
 * The open event is one cookie for the whole browser. Here the screen shows X while the cookie names Y (a second tab), which is
 * exactly what the browser sends: the cookie, and the event on screen in `x-shown-event`. Each action a secretary would press is
 * pressed, must refuse in words, and both events are then read whole: nothing in either may have moved. The same press from a screen
 * showing Y lands, so a refusal here is the rule and not a dead session.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-press-lands-on-the-event-it-shows.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
const screen = vi.hoisted(() => ({ shows: null as string | null }));
// The suite answers this question for every other audit (`vitest.audit.setup.ts`); this one asks it for real.
vi.unmock("@/lib/services/shown-event-header");
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(screen.shows === null ? {} : { "x-shown-event": screen.shows }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

import { getSession, sign } from "@/lib/auth";
import { sessionValue } from "@/lib/domain/session-token";
import { OTHER_EVENT_WORDS, isOtherEventError } from "@/lib/domain/shown-event";
import { requireEventSession, requireScreen } from "@/lib/page-helpers";
import { addSignup, addStage, launchTournament, saveEvent, setInviteMessage, setTournamentDates } from "@/app/actions/tournament";
import { setEventMoneyMode } from "@/app/actions/money-setup";
import { saveOrganizationNoun } from "@/app/actions/organization";
import { saveTeeSheet } from "@/app/actions/tee-sheet";

const prisma = new PrismaClient();
const MARK = `zz-shown-event-${process.pid}`;
const CALLER = `${MARK}-caller@example.invalid`;
let userId = "";
const made: { x: string; y: string; clubY: string } = { x: "", y: "", clubY: "" };

/** A draft that Launch would launch: a round, two in the field and a day. */
async function tournament(name: string) {
  const org = await prisma.organization.create({ data: { name: `${MARK} ${name} Club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${MARK} ${name}`, status: "draft", format: "match", dates: "Sat 18 Dec 2027", startOn: "2027-12-18",
      endOn: "2027-12-18", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${name}`,
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email: CALLER, name: "Zz Caller", role: "admin" } });
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId, role: "owner" } });
  await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, playedOn: "2027-12-18" } });
  for (let i = 0; i < 2; i += 1) {
    await prisma.player.create({ data: { eventId: event.id, name: `Zz Player ${i + 1}`, email: `${MARK}-${name}-${i}@example.invalid`, handicap: 10, seed: i + 1, status: "confirmed" } });
  }
  return { id: event.id, orgId: org.id };
}

/** Everything of an event a press here could move, and its club's own row. */
const whole = async (id: string) => {
  const event = await prisma.event.findUniqueOrThrow({ where: { id }, include: { stages: { orderBy: { id: "asc" } }, players: { orderBy: { id: "asc" } }, organization: true } });
  return JSON.stringify({ event, trail: await prisma.auditLog.count({ where: { eventId: id } }) });
};

const details = (name: string) => ({
  name, dates: "", format: "match", course: "", courseId: "", city: "", address: "", regDeadline: "", capacity: 0,
  playerCountMode: "registration", courseMode: "fixed", startOn: "2028-01-08", endOn: "2028-01-08",
});

/** Presses a secretary makes from set-up, field, rounds, tee sheet, money and the club. `words` is what the press says when refused. */
const PRESSES: Array<{ what: string; press: () => Promise<unknown>; words: "returned" | "thrown" }> = [
  { what: "Launch", press: () => launchTournament(), words: "returned" },
  { what: "Save event", press: () => saveEvent(details(`${MARK} Renamed`)), words: "returned" },
  { what: "Save dates", press: () => setTournamentDates("2028-01-08", "2028-01-08", false), words: "returned" },
  { what: "Add to field", press: () => addSignup({ name: "Zz Newcomer", email: `${MARK}-new@example.invalid`, phone: "", handicap: 9 } as never), words: "returned" },
  { what: "Add round", press: () => addStage("Stroke Play Round"), words: "returned" },
  { what: "Invite message", press: () => setInviteMessage("zz words"), words: "thrown" },
  { what: "Money off", press: () => setEventMoneyMode("off" as never), words: "thrown" },
  { what: "Tee sheet", press: () => saveTeeSheet("no-such-round", [] as never, false), words: "thrown" },
  { what: "The club's word", press: () => saveOrganizationNoun("society"), words: "thrown" },
];

const pressed = async (press: () => Promise<unknown>): Promise<string> => {
  try {
    const said = (await press()) as { ok?: boolean; error?: string } | undefined;
    return said && said.ok !== true && typeof said.error === "string" ? `returned: ${said.error}` : "landed";
  } catch (e) {
    return isOtherEventError(e) ? `thrown: ${(e as Error).message}` : `threw something else: ${String(e)}`;
  }
};

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { email: CALLER, name: "Zz Caller", emailVerifiedAt: new Date() } })).id;
  made.x = (await tournament("x")).id;
  const y = await tournament("y");
  made.y = y.id;
  made.clubY = y.orgId;
});

beforeEach(() => {
  jar.clear();
  jar.set("ng_session", sign(sessionValue(userId)));
  jar.set("ng_active_event", sign(made.y));
  screen.shows = null;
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

describe("the screen shows X while Y is the open event", () => {
  for (const { what, press, words } of PRESSES) {
    it(`${what}: refused in words, and neither event changes`, async () => {
      const before = [await whole(made.x), await whole(made.y)];
      screen.shows = made.x;
      expect(await pressed(press)).toBe(`${words}: ${OTHER_EVENT_WORDS}`);
      // A tab from before this rule, or a caller that is no screen, says nothing: the same answer.
      screen.shows = null;
      expect(await pressed(press), "a press that does not say its event").toBe(`${words}: ${OTHER_EVENT_WORDS}`);
      expect([await whole(made.x), await whole(made.y)]).toEqual(before);
    });
  }

  it("CONTROL: from a screen showing Y the same presses land on Y, and X is still untouched", async () => {
    const x = await whole(made.x);
    screen.shows = made.y;
    await setInviteMessage("zz the right event");
    expect(await pressed(() => addSignup({ name: "Zz Newcomer", email: `${MARK}-new@example.invalid`, phone: "", handicap: 9 } as never))).toBe("landed");
    expect(await pressed(() => saveEvent(details(`${MARK} y renamed`)))).toBe("landed");
    expect(await pressed(() => saveOrganizationNoun("society"))).toBe("landed");
    const y = await prisma.event.findUniqueOrThrow({ where: { id: made.y }, include: { players: true } });
    expect(y.inviteMessage).toBe("zz the right event");
    expect(y.name).toBe(`${MARK} y renamed`);
    expect(y.players.map((p) => p.name)).toContain("Zz Newcomer");
    expect(await pressed(() => launchTournament())).toBe("landed");
    expect((await prisma.event.findUniqueOrThrow({ where: { id: made.y } })).status).toBe("live");
    expect(await whole(made.x)).toBe(x);
  });
});

describe("the event that was open has been deleted", () => {
  it("an organizer's screens go to the list, which says so; the list itself opens; nobody is sent anywhere while it exists", async () => {
    const gone = await tournament("gone");
    jar.set("ng_active_event", sign(gone.id));
    expect((await requireEventSession()).eventId, "CONTROL: it opens while it exists").toBe(gone.id);
    expect((await getSession())?.openEventDeleted).toBeUndefined();

    await prisma.event.delete({ where: { id: gone.id } });
    expect((await getSession())?.openEventDeleted).toBe(true);
    await expect(requireEventSession()).rejects.toThrow("redirect /tournaments");
    await expect(requireScreen("event")).rejects.toThrow("redirect /tournaments");
    expect((await requireScreen("tournaments")).openEventDeleted).toBe(true);
  });

  it("one they were only taken out of still exists, and is not called deleted", async () => {
    const left = await tournament("left");
    await prisma.account.deleteMany({ where: { eventId: left.id } });
    await prisma.organizationMember.deleteMany({ where: { organizationId: left.orgId } });
    jar.set("ng_active_event", sign(left.id));
    const session = await getSession();
    expect(session?.eventId).not.toBe(left.id);
    expect(session?.openEventDeleted).toBeUndefined();
  });
});
