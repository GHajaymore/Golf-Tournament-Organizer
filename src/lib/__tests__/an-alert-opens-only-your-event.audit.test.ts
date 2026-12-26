import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * WHERE A TAPPED ALERT LANDS, AGAINST REAL ROWS (W4, 18 Dec 2026): `GET /open/<event id>`.
 *
 * One club with events A and B, another club with event C. Esme plays in A and B, Robin is a guest of A and Tobin a guest
 * of C, each with a player link. Four more people hold only a seat at A and B's club. Every case reads the three things
 * the answer is made of: the status, the `Location`, and the browser's cookies, and then asks the app's own reader which
 * event is now on the screen.
 *
 *   somebody in the event            it is the open one, and Today
 *   somebody not in it, or no such   told so on /open, the same answer for both, and no cookie touched
 *   a seat at the club               every event of that club and none of another's; a "guest" seat opens none
 *   a guest's link                   its own event only; one that has ended goes to /p, which says so
 *   a sign-in and a link together    the tap decides which of the two speaks, both ways
 *   nobody                           signs in, and comes back to this address
 *   a sign-in that has ended         the same as nobody
 *   while sign-ins are held          an account is nobody; a guest's link still opens its event
 *   the cookies it writes            httpOnly, SameSite=Lax, for this whole site and no other host
 *   a browser fetching ahead         nothing at all
 *   an id that is not one            never a way off this site
 *   somebody whose entry is waiting  opens it as anybody in it does, by account or by link (QA, 20 Dec 2026, and the three below)
 *   an archived event                opens as the event switcher opens it, because it is kept to be read
 *   an event deleted since           told so on /open, or on /p for a guest, and no cookie touched
 *   a card of A saved with B open    a stroke card is kept on A; a match card is refused in words; nothing lands on B
 *
 * Fixtures: `zz-alert-lands`, invented names, `@example.invalid`, deleted in a `finally`.
 */

const jar = vi.hoisted(() => new Map<string, string>());
/** What each cookie was written with, which the jar itself does not keep. */
const writtenWith = vi.hoisted(() => new Map<string, Record<string, unknown>>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string, options?: Record<string, unknown>) => {
      jar.set(name, value);
      writtenWith.set(name, options ?? {});
    },
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => ({ get: () => null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { enterTournament } from "@/app/actions/auth";
import { keepMyMatchHoles, saveScorecard } from "@/app/actions/tournament";
import { GET } from "@/app/open/[eventId]/route";
import { createSession, setActiveEvent, sign } from "@/lib/auth";
import { choosePlayerViewCookie, setGuestCookie } from "@/lib/guest-auth";
import { getPlayerViewer } from "@/lib/player-viewer";
import { ensurePass, rotatePass } from "@/lib/services/player-link";
import { purgeEvent } from "@/lib/services/purge";
import { SIGNINS_KEY, signInsHeld } from "@/lib/services/signins-switch";
import { openEventPath } from "@/lib/domain/event-address";
import { SESSION_SECONDS, sessionValue } from "@/lib/domain/session-token";
import { SECURE_COOKIES } from "@/lib/secure-cookies";

const prisma = new PrismaClient();
const MARK = "zz-alert-lands";
const MEMBER = `${MARK}-member@example.invalid`;
const SITE = "https://club.example.invalid";
/** The shape of an id, and nobody's. */
const NO_SUCH_EVENT = "cm0000zznosuchevent000000";

let A = "";
let B = "";
let C = "";
/** The club A and B belong to. */
let larkfield = "";
let memberUser = "";
let guestOfA = "";
let guestOfC = "";
/** People with a seat at A and B's club, by its role, and no account in any event. */
const SEATS = ["owner", "admin", "member", "guest"] as const;
const seated = new Map<string, string>();

async function cleanUp() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

async function club(name: string) {
  return (await prisma.organization.create({ data: { name: `${MARK} ${name}`, kind: "club", timeZone: "UTC" }, select: { id: true } })).id;
}
async function liveEvent(organizationId: string, name: string) {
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
      shareToken: `${MARK}-${name.toLowerCase().replace(/\W/g, "")}-${Date.now()}`,
    },
    select: { id: true },
  });
  return event.id;
}
let seed = 1;
async function entry(eventId: string, name: string, extra: { email?: string; standing?: string }) {
  const p = await prisma.player.create({
    data: { eventId, name, email: extra.email ?? "", standing: extra.standing ?? "", status: "confirmed", handicap: 10, seed: seed++ },
    select: { id: true },
  });
  return p.id;
}
/** Esme entered in an event, with the account her entry gives her there. */
async function enterEsme(eventId: string) {
  const id = await entry(eventId, "Esme Fairholt", { email: MEMBER });
  await prisma.account.create({ data: { eventId, name: "Esme Fairholt", email: MEMBER, role: "player" } });
  return id;
}
/** A guest entered in an event, with a player link. */
async function enterGuest(eventId: string, name: string) {
  const id = await entry(eventId, name, { standing: "guest" });
  expect((await ensurePass(eventId, id, "Corin Abernethy")).ok, "CONTROL: the fixture's guest got no link").toBe(true);
  return id;
}

/** A tap: the address opened as a page, which is what a browser sends for one. */
async function tap(eventId: string, headers: Record<string, string> = { "Sec-Fetch-Dest": "document" }) {
  const res = await GET(new Request(`${SITE}${openEventPath(eventId)}`, { headers }), { params: Promise.resolve({ eventId }) });
  return { status: res.status, location: res.headers.get("location"), cache: res.headers.get("cache-control"), robots: res.headers.get("x-robots-tag"), body: await res.text() };
}
/** The whole of a "go there" answer: never kept by a cache, never indexed. */
const sentTo = (location: string) => ({ status: 307, location, cache: "no-store", robots: "noindex, nofollow", body: "" });
const held = () => Object.fromEntries(jar);

async function signIn(openEvent: string, userId = memberUser) {
  expect(await createSession(userId), "CONTROL: the fixture's person could not sign in").toBe(true);
  await setActiveEvent(openEvent);
}
async function holdLink(playerId: string) {
  const pass = await prisma.playerPass.findUniqueOrThrow({ where: { playerId }, select: { id: true, version: true } });
  await setGuestCookie(pass.id, pass.version);
}
/** Whose screen Today now is, and for which event: the player app's own reader. */
async function today() {
  const v = await getPlayerViewer();
  return v ? { event: v.eventId, as: v.guest ? "guest" : "account" } : null;
}

beforeAll(async () => {
  await cleanUp();
  larkfield = await club("Larkfield");
  const brackenmoor = await club("Brackenmoor");
  A = await liveEvent(larkfield, "Storm Cup");
  B = await liveEvent(larkfield, "Harbour Medal");
  C = await liveEvent(brackenmoor, "Autumn Cup");
  memberUser = (await prisma.user.create({ data: { email: MEMBER, name: "Esme Fairholt", password: "x:unusable", emailVerifiedAt: new Date() } })).id;
  for (const eventId of [A, B]) await enterEsme(eventId);
  for (const role of SEATS) {
    const user = await prisma.user.create({ data: { email: `${MARK}-seat-${role}@example.invalid`, name: `Zz Seat ${role}`, password: "x:unusable", emailVerifiedAt: new Date() } });
    await prisma.organizationMember.create({ data: { organizationId: larkfield, userId: user.id, role } });
    seated.set(role, user.id);
  }
  guestOfA = await enterGuest(A, "Robin Vale");
  guestOfC = await enterGuest(C, "Tobin Quarrie");
});

afterAll(async () => {
  try {
    await cleanUp();
  } finally {
    await prisma.$disconnect();
  }
});

beforeEach(() => {
  jar.clear();
  writtenWith.clear();
});

describe("somebody signed in", () => {
  it("opens the event the alert is about, over the one the phone had open", async () => {
    await signIn(B);
    expect(await today(), "CONTROL: B should be open before the tap").toEqual({ event: B, as: "account" });
    const before = held();
    expect(await tap(A)).toEqual(sentTo("/me"));
    expect(await today()).toEqual({ event: A, as: "account" });
    expect({ ...held(), ng_active_event: "" }, "the tap changed more than which event is open").toEqual({ ...before, ng_active_event: "" });
  });

  it("is refused an event they are not in, and keeps the one they had", async () => {
    await signIn(B);
    const before = held();
    expect(await tap(C)).toEqual(sentTo("/open"));
    expect(held(), "a refusal touched the browser's cookies").toEqual(before);
    expect(await today()).toEqual({ event: B, as: "account" });
  });

  it("is told the same of an event that does not exist, so the answer says nothing about which events do", async () => {
    await signIn(B);
    const before = held();
    expect(await prisma.event.count({ where: { id: NO_SUCH_EVENT } }), "CONTROL: there is an event by this id").toBe(0);
    expect(await tap(NO_SUCH_EVENT)).toEqual(await tap(C));
    expect(held()).toEqual(before);
  });
});

describe("somebody with a seat at the club and no account in its events", () => {
  it.each(["owner", "admin", "member"])("%s: opens any event of their club, and none of another club's", async (role) => {
    for (const [from, about] of [[B, A], [A, B]]) {
      jar.clear();
      await signIn(from, seated.get(role) ?? "nobody");
      expect(await today(), "CONTROL: the other event should be open before the tap").toEqual({ event: from, as: "account" });
      expect(await tap(about)).toEqual(sentTo("/me"));
      expect(await today()).toEqual({ event: about, as: "account" });
    }
    const before = held();
    expect(await tap(C)).toEqual(sentTo("/open"));
    expect(held(), "a refusal touched the browser's cookies").toEqual(before);
    expect(await today()).toEqual({ event: B, as: "account" });
  });

  it("a \"guest\" seat opens none, and is given no open event", async () => {
    expect(await createSession(seated.get("guest")!), "CONTROL: the fixture's person could not sign in").toBe(true);
    const before = held();
    for (const event of [A, B, C]) expect(await tap(event), event).toEqual(sentTo("/open"));
    expect(held()).toEqual(before);
    expect(jar.has("ng_active_event")).toBe(false);
  });
});

describe("a guest on their player link", () => {
  it("opens their own event", async () => {
    await holdLink(guestOfA);
    const before = held();
    expect(await tap(A)).toEqual(sentTo("/me"));
    expect(held()).toEqual(before);
    expect(await today()).toEqual({ event: A, as: "guest" });
  });

  it("is refused any other", async () => {
    await holdLink(guestOfA);
    const before = held();
    for (const other of [B, C, NO_SUCH_EVENT]) expect(await tap(other), other).toEqual(sentTo("/open"));
    expect(held()).toEqual(before);
  });

  it("on a link that has ended, is sent where that is said", async () => {
    await holdLink(guestOfA);
    await rotatePass(A, guestOfA, "Corin Abernethy");
    const before = held();
    expect(await tap(A)).toEqual(sentTo("/p?ended=1"));
    expect(held()).toEqual(before);
  });
});

describe("somebody signed in who also holds a link to another event", () => {
  it("an alert about their own event opens it as themselves, whichever way they were looking", async () => {
    for (const looking of ["guest", "account"] as const) {
      jar.clear();
      await signIn(B);
      await holdLink(guestOfC);
      await choosePlayerViewCookie(looking);
      expect(await today(), "CONTROL").toEqual(looking === "guest" ? { event: C, as: "guest" } : { event: B, as: "account" });
      expect(await tap(A), looking).toEqual(sentTo("/me"));
      expect(await today(), `looking as ${looking}, the tap about A opened another event`).toEqual({ event: A, as: "account" });
    }
  });

  it("an alert about the link's event opens it through the link, whichever way they were looking", async () => {
    for (const looking of ["guest", "account"] as const) {
      jar.clear();
      await signIn(B);
      await holdLink(guestOfC);
      await choosePlayerViewCookie(looking);
      const open = jar.get("ng_active_event");
      expect(await tap(C), looking).toEqual(sentTo("/me"));
      expect(await today(), `looking as ${looking}, the tap about C opened another event`).toEqual({ event: C, as: "guest" });
      expect(jar.get("ng_active_event"), "the account's own open event was changed by the link's").toBe(open);
    }
  });
});

describe("somebody signed in who also holds a link to the same event, or one that has ended", () => {
  it("an alert about an event both reach opens it as themselves, whichever way they were looking", async () => {
    for (const looking of ["guest", "account"] as const) {
      jar.clear();
      await signIn(B);
      await holdLink(guestOfA);
      await choosePlayerViewCookie(looking);
      const before = held();
      expect(await today(), "CONTROL").toEqual({ event: B, as: "account" });
      expect(await tap(A), looking).toEqual(sentTo("/me"));
      expect(await today(), `looking as ${looking}`).toEqual({ event: A, as: "account" });
      expect({ ...held(), ng_active_event: "" }, "the tap changed more than which event is open").toEqual({ ...before, ng_active_event: "" });
    }
  });

  it("an alert about an event only an ended link reached is refused, and they keep the one they had", async () => {
    await signIn(B);
    await holdLink(guestOfC);
    expect((await rotatePass(C, guestOfC, "Corin Abernethy")).ok, "CONTROL: the link was not replaced").toBe(true);
    const before = held();
    expect(await tap(C)).toEqual(sentTo("/open"));
    expect(held()).toEqual(before);
    expect(await today()).toEqual({ event: B, as: "account" });
  });
});

describe("nobody", () => {
  it("is asked to sign in, and comes back to this address", async () => {
    const answer = await tap(A);
    expect(answer).toEqual(sentTo(`/?next=${encodeURIComponent(openEventPath(A))}`));
    expect(new URL(answer.location!, SITE).searchParams.get("next")).toBe(openEventPath(A));
    expect(held()).toEqual({});
  });
});

describe("somebody whose sign-in has ended", () => {
  const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000);
  /** A phone still holding a sign-in made this long ago, with B open. */
  async function holdSignInFrom(seconds: number) {
    jar.clear();
    jar.set("ng_session", sign(sessionValue(memberUser, secondsAgo(seconds))));
    await setActiveEvent(B);
  }
  async function isAskedToSignIn(why: string) {
    const before = held();
    expect(await tap(A), why).toEqual(sentTo(`/?next=${encodeURIComponent(openEventPath(A))}`));
    expect(held(), `${why}: the browser's cookies were changed`).toEqual(before);
  }

  it("CONTROL: the same sign-in, not ended, opens the event", async () => {
    await holdSignInFrom(300);
    expect(await tap(A)).toEqual(sentTo("/me"));
    expect(await today()).toEqual({ event: A, as: "account" });
  });

  it("by signing out everywhere or by a new password, is asked to sign in again", async () => {
    // Both presses end a sign-in by moving this one date (`signing-out-everywhere.audit.test.ts` presses the first).
    await prisma.user.update({ where: { id: memberUser }, data: { sessionsValidFrom: new Date() } });
    try {
      await holdSignInFrom(300);
      await isAskedToSignIn("ended by its owner");
    } finally {
      await prisma.user.update({ where: { id: memberUser }, data: { sessionsValidFrom: null } });
    }
  });

  it("by its age, is asked to sign in again", async () => {
    await holdSignInFrom(SESSION_SECONDS + 60);
    await isAskedToSignIn("older than a sign-in lasts");
  });
});

describe("while sign-ins are held", () => {
  const VARS = ["VERCEL_ENV", "OWNER_EMAILS", "SIGNINS", "SIGNIN_ALLOW_EMAILS"] as const;

  /** Production with an owner to let through and the switch not pressed, for as long as `run` takes. */
  async function whileHeld(run: () => Promise<void>) {
    const was = VARS.map((k) => [k, process.env[k]] as const);
    const row = await prisma.platformSetting.findUnique({ where: { key: SIGNINS_KEY }, select: { value: true } });
    try {
      await prisma.platformSetting.deleteMany({ where: { key: SIGNINS_KEY } });
      process.env.VERCEL_ENV = "production";
      process.env.OWNER_EMAILS = `${MARK}-owner@example.invalid`;
      delete process.env.SIGNINS;
      delete process.env.SIGNIN_ALLOW_EMAILS;
      expect(await signInsHeld(), "CONTROL: sign-ins are not held").toBe(true);
      await run();
    } finally {
      for (const [k, v] of was) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      if (row) await prisma.platformSetting.upsert({ where: { key: SIGNINS_KEY }, update: { value: row.value }, create: { key: SIGNINS_KEY, value: row.value } });
    }
  }

  it("an account signed in before the hold goes to the front door, and opens nothing", async () => {
    await signIn(B);
    const before = held();
    await whileHeld(async () => {
      expect(await tap(A)).toEqual(sentTo(`/?next=${encodeURIComponent(openEventPath(A))}`));
      expect(held(), "a held account's cookies were changed").toEqual(before);
    });
    // CONTROL: it was the hold that refused them, and nothing else about this sign-in.
    expect(await tap(A)).toEqual(sentTo("/me"));
    expect(await today()).toEqual({ event: A, as: "account" });
  });

  it("a guest's link still opens its event", async () => {
    await holdLink(guestOfA);
    await whileHeld(async () => {
      expect(await tap(A)).toEqual(sentTo("/me"));
      expect(await today()).toEqual({ event: A, as: "guest" });
    });
  });
});

/** Alerts about play go to confirmed entries, so this is somebody moved back to waiting after theirs was sent. */
describe("somebody whose entry has gone back to waiting", () => {
  let day = "";
  let member = "";
  let guest = "";
  beforeAll(async () => {
    day = await liveEvent(larkfield, "Waiting Day");
    member = await enterEsme(day);
    guest = await enterGuest(day, "Linnet Garrow");
  });
  const moveTo = (id: string, status: string) => prisma.player.update({ where: { id }, data: { status } });

  it.each(["pending", "waitlisted"])("%s: a member opens the event the alert is about", async (status) => {
    await moveTo(member, status);
    await signIn(B);
    expect(await today(), "CONTROL: B should be open before the tap").toEqual({ event: B, as: "account" });
    expect(await tap(day)).toEqual(sentTo("/me"));
    expect(await today()).toEqual({ event: day, as: "account" });
  });

  it.each(["pending", "waitlisted"])("%s: a guest opens it through their link, still as somebody waiting", async (status) => {
    await moveTo(guest, status);
    await holdLink(guest);
    const before = held();
    expect(await tap(day)).toEqual(sentTo("/me"));
    expect(held()).toEqual(before);
    expect(await today()).toEqual({ event: day, as: "guest" });
    expect((await getPlayerViewer())?.guest?.status).toBe(status);
  });
});

/** Kept to be read, so it opens. That nothing in it can be changed is asked elsewhere, at every door that changes one. */
describe("an event in the archive of a club whose plan has ended", () => {
  let kept = "";
  let guest = "";
  beforeAll(async () => {
    kept = await liveEvent(larkfield, "Archived Cup");
    await enterEsme(kept);
    guest = await enterGuest(kept, "Merrin Tallow");
    await prisma.event.update({ where: { id: kept }, data: { archivedAt: new Date() } });
  });

  it("a member opens it, exactly as the event switcher does", async () => {
    await signIn(B);
    // The switcher ends in a redirect, which is thrown and carries where it goes.
    const went = await enterTournament(kept, "player").then(
      () => "nowhere",
      (e: { digest?: string }) => e.digest ?? String(e),
    );
    expect(went, "CONTROL: the switcher does not open it").toContain(";/me;");
    const switched = held();

    await setActiveEvent(B);
    expect(await today(), "CONTROL: B should be open before the tap").toEqual({ event: B, as: "account" });
    expect(await tap(kept)).toEqual(sentTo("/me"));
    expect(held(), "the tap left the browser other than the switcher does").toEqual(switched);
    expect(await today()).toEqual({ event: kept, as: "account" });
  });

  it("a guest opens it through their link", async () => {
    await holdLink(guest);
    const before = held();
    expect(await tap(kept)).toEqual(sentTo("/me"));
    expect(held()).toEqual(before);
    expect(await today()).toEqual({ event: kept, as: "guest" });
  });
});

describe("an event deleted after its alert was sent", () => {
  it("a member is told so on /open, and their cookies are left as they were", async () => {
    const gone = await liveEvent(larkfield, "Deleted Day");
    await enterEsme(gone);
    await signIn(B);
    expect(await tap(gone), "CONTROL: it opens while it exists").toEqual(sentTo("/me"));
    await purgeEvent(gone, { deliberate: true });
    expect(await prisma.event.count({ where: { id: gone } }), "CONTROL: it was not deleted").toBe(0);

    // The phone still had it open, and then has another of theirs open.
    for (const open of [gone, B]) {
      await setActiveEvent(open);
      const before = held();
      expect(await tap(gone)).toEqual(sentTo("/open"));
      expect(held(), "a refusal touched the browser's cookies").toEqual(before);
    }
    expect(await today()).toEqual({ event: B, as: "account" });
  });

  it("a guest of it is sent where an ended link is said, and their cookies are left as they were", async () => {
    const gone = await liveEvent(larkfield, "Deleted Guest Day");
    await holdLink(await enterGuest(gone, "Perrin Sedge"));
    expect(await tap(gone), "CONTROL: it opens while it exists").toEqual(sentTo("/me"));
    await purgeEvent(gone, { deliberate: true });
    expect(await prisma.event.count({ where: { id: gone } }), "CONTROL: it was not deleted").toBe(0);

    const before = held();
    expect(await tap(gone)).toEqual(sentTo("/p?ended=1"));
    expect(held()).toEqual(before);
    expect(await today()).toBeNull();
  });
});

/**
 * A PLAYER IN TWO EVENTS, with a card of one still on the phone when an alert about the other is tapped. The strokes are theirs
 * and are of the event they were played in, whichever is open: a stroke card names its round, so it is kept there. A match card
 * asks the open event, so until it names its own match it is refused in words and the phone keeps it: never "saved" over a
 * match nobody stored, and never on the event the alert opened.
 */
describe("a player in two events, saving a card of one after a tap opened the other", () => {
  type Played = { event: string; round: string; match: string; me: string };
  let mine: Played;
  let other: Played;

  /** The same in both, so a card sent to the wrong one would have a round and a match to land on. */
  async function played(name: string): Promise<Played> {
    const event = await liveEvent(larkfield, name);
    const me = await enterEsme(event);
    const against = await entry(event, "Hollis Wren", {});
    const round = await prisma.stage.create({ data: { eventId: event, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
    const matches = await prisma.stage.create({ data: { eventId: event, position: 1, type: "Round Robin", format: "Match Play", holes: 18 } });
    const flight = await prisma.group.create({ data: { eventId: event, name: "Zz Flight", position: 0 } });
    const match = await prisma.match.create({ data: { eventId: event, stageId: matches.id, groupId: flight.id, round: 1, playerAId: me, playerBId: against } });
    return { event, round: round.id, match: match.id, me };
  }
  /** Everything of an event a save could move. */
  async function whole(id: string) {
    const orderBy = { id: "asc" } as const;
    const event = await prisma.event.findUniqueOrThrow({
      where: { id },
      include: { stages: { orderBy }, players: { orderBy }, matches: { orderBy }, scorecards: { orderBy }, matchScorecards: { orderBy }, teamScorecards: { orderBy }, roundHandicaps: { orderBy } },
    });
    return JSON.stringify({ event, trail: await prisma.auditLog.count({ where: { eventId: id } }) });
  }
  /** Playing in one, and then the tap. */
  async function tapAboutTheOther() {
    await signIn(mine.event);
    expect((await getPlayerViewer())?.role, "CONTROL: a player there, and not staff").toBe("player");
    expect(await tap(other.event)).toEqual(sentTo("/me"));
    expect(await today()).toEqual({ event: other.event, as: "account" });
  }

  beforeAll(async () => {
    mine = await played("Links Day");
    other = await played("Dunes Day");
  });

  it("a stroke card is kept on its own event, and nothing lands on the one now open", async () => {
    const CARD: (number | null)[] = [4, 5, 3, 4, 6, 4, 3, 5, 4, ...new Array<null>(9).fill(null)];
    await tapAboutTheOther();
    const before = await whole(other.event);

    expect(await saveScorecard(mine.round, mine.me, CARD)).toMatchObject({ ok: true, stored: CARD });
    const cards = await prisma.scorecard.findMany({
      where: { OR: [{ eventId: { in: [mine.event, other.event] } }, { playerId: { in: [mine.me, other.me] } }] },
      select: { eventId: true, stageId: true, playerId: true, strokes: true },
    });
    expect(cards.map((c) => ({ ...c, strokes: JSON.parse(c.strokes) as unknown }))).toEqual([{ eventId: mine.event, stageId: mine.round, playerId: mine.me, strokes: CARD }]);
    expect(await whole(other.event), "something landed on the event the alert opened").toBe(before);
    expect(await today(), "the save moved the open event back").toEqual({ event: other.event, as: "account" });
  });

  it("a match card is refused in words, nothing is stored on either, and it goes once its own event is open again", async () => {
    const TAPPED: ("A" | null)[] = ["A", ...new Array<null>(17).fill(null)];
    const READ = new Array<null>(18).fill(null);
    await tapAboutTheOther();
    const before = [await whole(mine.event), await whole(other.event)];

    const said = await keepMyMatchHoles(mine.match, TAPPED, READ);
    expect(said.ok, "read as Sent over a match nobody stored").toBe(false);
    expect(said.error, "refused, and not in words").toMatch(/\w+ \w+/);
    expect([await whole(mine.event), await whole(other.event)]).toEqual(before);

    // CONTROL: the open event was the only thing in the way, and the holes the phone kept are not lost.
    expect(await tap(mine.event)).toEqual(sentTo("/me"));
    expect(await keepMyMatchHoles(mine.match, TAPPED, READ)).toEqual({ ok: true, holes: TAPPED, writeNo: expect.any(Number) });
    expect(JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: mine.match }, select: { holes: true } })).holes)).toEqual(TAPPED);
    expect(await whole(other.event), "something landed on the event the alert opened").toBe(before[1]);
  });
});

describe("the cookies a tap writes", () => {
  it("are httpOnly, SameSite=Lax, and for this whole site and no other host", async () => {
    await signIn(B);
    await holdLink(guestOfC);
    // C is the link's event, so a tap about A chooses the account's view and a tap about C the link's.
    for (const [about, writes] of [[A, ["ng_active_event", "ng_player_view"]], [C, ["ng_player_view"]]] as const) {
      writtenWith.clear();
      expect(await tap(about)).toEqual(sentTo("/me"));
      expect([...writtenWith.keys()].sort()).toEqual(writes);
      for (const [name, options] of writtenWith) {
        expect(options, name).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", secure: SECURE_COOKIES });
        expect(options, `${name} is sent to other hosts too`).not.toHaveProperty("domain");
      }
    }
  });
});

describe("a browser or the app fetching ahead", () => {
  const AHEAD: Record<string, string>[] = [
    { "Sec-Purpose": "prefetch" },
    { "Sec-Purpose": "prefetch;prerender" },
    { Purpose: "prefetch" },
    { "Next-Router-Prefetch": "1" },
    { RSC: "1" },
    { "Sec-Fetch-Dest": "empty" },
    { "Sec-Fetch-Dest": "iframe" },
    { "Sec-Fetch-Dest": "document", "Sec-Purpose": "prefetch" },
  ];
  it.each(AHEAD)("%o changes nothing and goes nowhere", async (headers) => {
    await signIn(B);
    const before = held();
    expect(await tap(A, headers)).toEqual({ status: 204, location: null, cache: "no-store", robots: "noindex, nofollow", body: "" });
    expect(held(), "the event was opened by something nobody pressed").toEqual(before);
  });

  it("CONTROL: an old browser that says nothing about itself is a person", async () => {
    await signIn(B);
    expect(await tap(A, {})).toEqual(sentTo("/me"));
    expect(await today()).toEqual({ event: A, as: "account" });
  });
});

describe("an id that is not an event's", () => {
  const HOSTILE = ["", "//evil.example", "/evil.example", "\\\\evil.example", "https://evil.example", "%2F%2Fevil.example", "../../owner", "a\r\nLocation: https://evil.example", "\u0000", "a".repeat(65), "javascript:alert(1)"];

  it("is refused in the usual words, and never leaves this site", async () => {
    for (const who of ["nobody", "member", "guest"]) {
      for (const id of HOSTILE) {
        jar.clear();
        if (who === "member") await signIn(B);
        if (who === "guest") {
          await ensurePass(C, guestOfC, "Corin Abernethy");
          await holdLink(guestOfC);
        }
        const before = held();
        const { status, location } = await tap(id);
        const said = `${who}, ${JSON.stringify(id)}`;
        expect(status, said).toBe(307);
        expect(location, `${said}: not one path on this site`).toMatch(/^\/(?![/\\])/);
        expect(new URL(location!, SITE).origin, said).toBe(SITE);
        expect(location, said).toBe("/open");
        expect(held(), said).toEqual(before);
      }
    }
  });
});
