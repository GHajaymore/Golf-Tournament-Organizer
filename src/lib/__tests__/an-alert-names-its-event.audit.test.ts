import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * AN ALERT SAYS WHICH EVENT IT IS ABOUT, IN THE ADDRESS A TAP OPENS (W4, 18 Dec 2026).
 *
 * A player is in two live events, A and B. A phone has one event open at a time, so an alert about A whose address does
 * not name A opens whichever event the phone had: "Play is suspended" over a screen that says nothing is.
 *
 * Every alert is sent by the real sender, for A and then for B, to the same phone, with `web-push` stubbed. What is asked
 * is only that the two addresses DIFFER: how the event is named is the builder's, and that the address opens the right
 * event is `e2e/alert-opens-its-event.spec.ts`. Beside it, what any such address must keep: it stays on this site, and it
 * carries no code, token or address of a person, because a lock screen and a push service both see it.
 *
 * Fixtures: `zz-alert-address`, invented names, `@example.invalid`, deleted in a `finally`.
 */

let session: { eventId: string; email: string; name: string; role: string; viewRole: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const sent = vi.hoisted(() => ({ list: [] as { endpoint: string; body: string }[] }));
vi.mock("web-push", () => ({
  default: {
    setVapidDetails: () => {},
    sendNotification: async (sub: { endpoint: string }, body: string) => {
      sent.list.push({ endpoint: sub.endpoint, body });
      return {};
    },
  },
}));
process.env.VAPID_PUBLIC_KEY = "zz-public";
process.env.VAPID_PRIVATE_KEY = "zz-private";

const { suspendPlay, resumePlay } = await import("@/app/actions/play-status");
const { notifyLineupPublished } = await import("@/lib/services/cup-notify");
const { notifyRoundsMoved } = await import("@/lib/services/round-moved-notify");
const { notifyTeeTimesPublished, notifyTeeSheetTakenBack } = await import("@/lib/services/tee-time-notify");

const prisma = new PrismaClient();
const MARK = "zz-alert-address";
const MEMBER = `${MARK}-member@example.invalid`;
const PHONE = `https://push.example.invalid/${MARK}`;

type Ev = { id: string; name: string; stageId: string; playerId: string; secrets: string[] };
let A: Ev;
let B: Ev;

async function cleanUp() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { startsWith: PHONE } } });
}

async function liveEvent(organizationId: string, name: string): Promise<Ev> {
  const shareToken = `${MARK}-${name.toLowerCase().replace(/\W/g, "")}-${Date.now()}`;
  const event = await prisma.event.create({
    data: {
      organizationId,
      name: `${MARK} ${name}`,
      status: "live",
      launchedAt: new Date(),
      shape: "single",
      format: "stroke",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken,
    },
  });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" },
  });
  const player = await prisma.player.create({
    data: { eventId: event.id, name: "Esme Fairholt", email: MEMBER, status: "confirmed", handicap: 10, seed: 1 },
  });
  const secrets = [shareToken, event.registrationToken, event.registrationCode, MEMBER].filter((s): s is string => !!s);
  return { id: event.id, name: event.name, stageId: stage.id, playerId: player.id, secrets };
}

const sheetOf = (e: Ev) => ({
  savedAt: new Date().toISOString(),
  startType: "tee" as const,
  groups: [{ name: "Group 1", startHole: 1, time: "8:10 AM", playerIds: [e.playerId] }],
  byHand: [],
});
const asOrganizerOf = (e: Ev) => {
  session = { eventId: e.id, email: `${MARK}-staff@example.invalid`, name: "Corin Abernethy", role: "admin", viewRole: "admin" };
};

/** Five lines of code send an alert; the first of them sends two, so there are six here. `title` is the CONTROL that it is that one. */
const ALERTS: { name: string; title: RegExp; send: (e: Ev) => Promise<unknown> }[] = [
  {
    name: "play suspended",
    title: /^Play is suspended$/,
    send: async (e) => {
      asOrganizerOf(e);
      expect(await suspendPlay("Lightning in the area")).toEqual({ ok: true });
    },
  },
  {
    name: "play resumed",
    title: /^Play has resumed$/,
    send: async (e) => {
      asOrganizerOf(e);
      await prisma.event.update({ where: { id: e.id }, data: { playSuspendedAt: new Date() } });
      expect(await resumePlay()).toEqual({ ok: true });
    },
  },
  {
    name: "tee time set",
    title: /tee time is set/i,
    send: (e) =>
      notifyTeeTimesPublished({ eventId: e.id, stageId: e.stageId, previous: null, next: sheetOf(e), firstPublish: true, roundLabel: "", eventName: e.name }),
  },
  {
    name: "tee times taken back",
    title: /tee time is being changed/i,
    send: (e) => notifyTeeSheetTakenBack({ eventId: e.id, stageId: e.stageId, sheet: sheetOf(e), roundLabel: "", eventName: e.name }),
  },
  {
    name: "round moved",
    title: /has moved to/i,
    send: (e) => notifyRoundsMoved(e.id, [{ stageId: e.stageId, before: "2031-05-03", after: "2031-05-10" }]),
  },
  {
    name: "line-up announced",
    title: /match is set/i,
    send: (e) =>
      notifyLineupPublished(e.id, {
        // One id for both, so nothing but the event can make the two addresses differ.
        id: `${MARK}-session`,
        name: "Day 1",
        kind: "Singles",
        matches: [{ a: ["Esme Fairholt"], aIds: [e.playerId], b: ["Robin Vale"], bIds: [] }],
      }),
  },
];

/** The one notice this alert sent about `e`, as the phone gets it. */
async function alertFor(alert: (typeof ALERTS)[number], e: Ev): Promise<{ title: string; url: string }> {
  sent.list.length = 0;
  await alert.send(e);
  expect(sent.list.map((s) => s.endpoint), `"${alert.name}" was not sent once to the player's phone, so nothing here is proved`).toEqual([PHONE]);
  const notice = JSON.parse(sent.list[0].body) as { title: string; url: string };
  expect(notice.title, "another alert than the one asked for").toMatch(alert.title);
  return notice;
}

beforeAll(async () => {
  await cleanUp();
  const org = await prisma.organization.create({ data: { name: `${MARK} Larkfield`, kind: "club", timeZone: "UTC", country: "GB" } });
  A = await liveEvent(org.id, "Storm Cup");
  B = await liveEvent(org.id, "Harbour Medal");
  await prisma.pushSubscription.create({ data: { endpoint: PHONE, email: MEMBER, p256dh: "zz-p256dh", auth: "zz-auth" } });
});

afterAll(async () => {
  try {
    await cleanUp();
  } finally {
    await prisma.$disconnect();
  }
});

describe.each(ALERTS)("the alert: $name", (alert) => {
  it("is sent to the phone, with an address on this site that gives nothing away", async () => {
    for (const e of [A, B]) {
      const { url } = await alertFor(alert, e);
      expect(new URL(url, "https://club.example.invalid").origin, `the address "${url}" leaves this site`).toBe("https://club.example.invalid");
      expect(url.startsWith("/"), `the address "${url}" is not a path on this site`).toBe(true);
      for (const secret of e.secrets) expect(decodeURIComponent(url).includes(secret), "the address carries a code, a token or an email").toBe(false);
    }
  });

  it("names its event: the same alert about another event has another address", async () => {
    const aboutA = (await alertFor(alert, A)).url;
    const aboutB = (await alertFor(alert, B)).url;
    expect(aboutA, `both events' alerts open "${aboutA}", which is whichever event the phone has open`).not.toBe(aboutB);
  });
});
