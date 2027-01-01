import "dotenv/config";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * TWO DESKS ON EVENT DETAILS IN THE NEW LOOK (RD-07; D19-UNTOUCHED-BOX, the Golf Product Lead's ruling of 22 Dec 2026).
 *
 * The secretary opens Event details. While it is on their screen somebody else at the club changes the event. The secretary, who has
 * not seen that, saves a line. For each of the room's eleven saves: the later one is told, in words that name what the club holds now,
 * and nothing the first one kept is written over. The card stays as it was typed, and Save pressed again keeps it: they have seen it.
 *
 * Whole: the page itself reads real rows, the card it draws is pressed as a person presses it, and the real doors answer. Nothing here
 * says how a press tells the club what it saw; that every caller does is `every-caller-of-a-seen-door-says-what-it-saw.test.ts`.
 *
 *   ED-1   Course                  another course chosen meanwhile
 *   ED-1n  Name                    the course and the format changed meanwhile: the name is kept, they stay, and it is said
 *   ED-1r  Result                  there are two answers, so the other desk's change is the one chosen here: saved, nothing to be told
 *   ED-1p  Course, the town only   the street changed meanwhile: it stays
 *   ED-1q  Course, the town only   another course chosen meanwhile: it stays, and it is said
 *   ED-2   Date                    the days moved meanwhile
 *   ED-2t  Date                    the dates marked as not settled meanwhile: they stay so
 *   ED-3   Days                    the days moved meanwhile
 *   ED-3t  Days, "not settled" only  the event moved a week meanwhile: saved at the first press, the days and the round where they were put
 *   ED-4   Tees                    another set chosen meanwhile
 *   ED-5   Tees, Use the standard  the same, by the press on the shut line
 *   ED-6   Tees, as the standard   the course's standard set meanwhile: the event's own are kept, the course's stay
 *   ED-7   Other tees              the choice changed meanwhile
 *   ED-8   Scores                  the same answer changed meanwhile
 *   ED-8k  Scores                  ANOTHER of its answers changed meanwhile: both stand, and it is said
 *   ED-9   Scores, Use the standard
 *
 *   After a refusal, the page read again and Save pressed once more: what was never changed here goes with the club, not with this card.
 *   ED-8r  Scores                  the answer chosen here AND another of the line changed meanwhile
 *   ED-11r Sign-in                 the same, for the way in and the weekly sign-up
 *   ED-1s  Course, by hand         the course AND its town and street changed meanwhile
 *   ED-1u  Course, the town only   refused for another reason, and the course changed before Save is pressed again
 *   ED-8b  Scores                  an answer changed and put back, in a line where another is changed: it was not changed here
 *
 *   ED-10  Leaderboard             who can see it changed meanwhile
 *   ED-11  Sign-in                 how players sign in changed meanwhile
 *
 *   ED-C   controls, one a save: nobody else about, each is saved at the first press
 *   ED-C2  the same line saved twice before the page is read again, and ED-C3 with a card typed for the first course: a person's own save is their own
 *   ED-L   the answer to a save was lost, and another day is chosen over it: the club holds the person's own first day, and takes the second
 *   ED-R   refused, the page is drawn again with what the club holds, and the choice is still there to be kept
 *   ED-P   put back with Cancel, then chosen afresh over what the page shows by then: kept at the first press
 *   ED-F   refused, then changed AGAIN by the other desk: refused again. Saying it once is not leave to write over anything
 *
 * Every name is invented and carries the mark; the rows are deleted by it.
 *
 *   npx vitest run --config vitest.audit.config.ts event-details-two-desks
 */
const club = vi.hoisted(() => {
  const at = { pending: [] as Promise<unknown>[], handed: [] as { door: string; args: unknown[] }[], lose: false };
  /** The real door, watched: its answer is waited for, and where a row asks, lost on its way back after the club has kept it. */
  const watched = (real: Record<string, unknown>, ...names: string[]) => ({
    ...real,
    ...Object.fromEntries(
      names.map((name) => [
        name,
        (...args: unknown[]) => {
          at.handed.push({ door: name, args });
          const lost = at.lose;
          at.lose = false;
          const answer = (real[name] as (...a: unknown[]) => Promise<unknown>)(...args).then((a) => {
            if (lost) throw new TypeError("Failed to fetch");
            return a;
          });
          at.pending.push(answer);
          return answer;
        },
      ]),
    ),
  });
  return { ...at, at, watched };
});
vi.mock("@/app/actions/tournament", async (original) => club.watched(await original(), "saveEvent", "setTournamentDates"));
vi.mock("@/app/actions/courses", async (original) => club.watched(await original(), "setEventCourses", "setEventDefaultTee"));
vi.mock("@/app/actions/settings", async (original) => club.watched(await original(), "saveTournamentSettings"));
vi.mock("@/app/actions/standard-tees", async (original) => club.watched(await original(), "setStandingTees"));

const session = { email: "", name: "zz-two-desks secretary", eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/page-helpers", async (original) => ({ ...(await original<object>()), requireScreen: async () => session }));
/** The Event room as it is once switched on, and no other: its own lines for the leaderboard and the sign-in are drawn. */
vi.mock("@/lib/services/screens-shown", () => ({ screensShownFor: async () => new Set(["event"]), screensShownForAction: async () => new Set(["event"]) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/event",
  redirect: (to: string) => {
    throw new Error(`sent to ${to}`);
  },
  notFound: () => {},
  unstable_rethrow: () => {},
  unstable_isUnrecognizedActionError: () => false,
}));
vi.mock("@/components/RoomLink", async () => {
  const react = await import("react");
  return { default: ({ children, ...rest }: { children?: unknown } & Record<string, unknown>) => react.createElement("a", rest as never, children as never) };
});
vi.mock("@/components/scope-lock-focus", () => ({ SCOPE_LOCK_BANNER_ID: "scope-lock-banner", focusScopeLockBanner: () => {} })); // it watches the page
vi.mock("@/lib/bring-into-view", async (original) => ({ ...(await original<object>()), bringIntoView: () => {} })); // it measures the page
/** The course box has a test of its own; here it is a press for each course. */
vi.mock("@/components/CoursePicker", async () => {
  const react = await import("react");
  return {
    CoursePicker: ({ options, onChange }: { options: { id: string; name: string }[]; onChange: (id: string) => void }) =>
      react.createElement("div", null, [
        ...options.map((c) => react.createElement("button", { key: c.id, type: "button", onClick: () => onChange(c.id) }, `Pick ${c.name}`)),
        react.createElement("button", { key: "by-hand", type: "button", onClick: () => onChange("__other") }, "Enter it by hand"),
      ]),
  };
});

const { PLAYER_ACCESS_LABEL } = await import("@/lib/tournament-settings");
const { default: EventPage } = await import("@/app/(app)/event/page");
const { EventDetails } = await import("@/components/event/EventDetails");
const { draw, saying, settled, the, typeInto } = await import("./untouched-money-box-harness");
const { act } = await import("./pressable");
type Screen = Awaited<ReturnType<typeof draw>>;

const prisma = new PrismaClient();
const MARK = "zz-two-desks";
const RUN = `${process.pid}`;
const EMAIL = `${MARK}-${RUN}@example.invalid`;
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const ANOTHER = "on another screen";

const ids = { org: "", event: "", brackenholm: "", thornwick: "", cowlEdge: "", white: "", blue: "", yellow: "" };
const names = { brackenholm: `${MARK} Brackenholm`, thornwick: `${MARK} Thornwick`, cowlEdge: `${MARK} Cowl Edge` };

async function scrub() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}
const course = async (name: string) =>
  (await prisma.course.create({
    data: { organizationId: ids.org, name, city: "Zedbury", pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(SI), yards: JSON.stringify(PARS.map((p) => p * 95)) },
    select: { id: true },
  })).id;
const tee = async (courseId: string, name: string, position: number, slopeRating: number) =>
  (await prisma.tee.create({ data: { courseId, name, gender: "any", position, courseRating: 71.2, slopeRating, par: 71 }, select: { id: true } })).id;

beforeAll(async () => {
  await scrub();
  ids.org = (await prisma.organization.create({ data: { name: `${MARK} club ${RUN}`, kind: "club", timeZone: "America/New_York", locale: "en-US" } })).id;
  const user = await prisma.user.create({ data: { email: EMAIL, name: session.name, password: "x:unusable", emailVerifiedAt: new Date() } });
  await prisma.organizationMember.create({ data: { organizationId: ids.org, userId: user.id, role: "owner" } });
  session.email = EMAIL;
  ids.brackenholm = await course(names.brackenholm);
  ids.thornwick = await course(names.thornwick);
  ids.cowlEdge = await course(names.cowlEdge);
  ids.white = await tee(ids.brackenholm, "White", 0, 125);
  ids.blue = await tee(ids.brackenholm, "Blue", 1, 131);
  ids.yellow = await tee(ids.brackenholm, "Yellow", 2, 118);
});

/** The event as both desks first saw it: one day at Brackenholm off the White tees, with nothing changed from the standard. */
beforeEach(async () => {
  vi.stubGlobal("location", { hash: "", href: "https://example.invalid/event", origin: "https://example.invalid", pathname: "/event" });
  await prisma.event.deleteMany({ where: { organizationId: ids.org } });
  await prisma.course.update({ where: { id: ids.brackenholm }, data: { standingTeeId: ids.white } });
  const event = await prisma.event.create({
    data: {
      organizationId: ids.org, name: `${MARK} Spring Medal`, format: "stroke", dates: "May 1, 2099", startOn: "2099-05-01", endOn: "2099-05-01",
      course: names.brackenholm, courseId: ids.brackenholm, city: "Zedbury", address: "", regDeadline: "", shareToken: `${MARK}-${randomBytes(6).toString("hex")}`,
      defaultTeeId: ids.white, scoreEntryBy: "players", scoreEntryWindow: "during", voiceEntry: true, scoreApproval: "staff", attestBy: "marker",
      leaderboardVisibility: "participants", playerAccess: "email", attendanceMode: "everyone", teePolicy: "own",
    },
  });
  ids.event = event.id;
  await prisma.eventCourse.create({ data: { eventId: event.id, courseId: ids.brackenholm } });
  await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", playedOn: "2099-05-01" } });
  await prisma.account.create({ data: { eventId: event.id, email: EMAIL, name: session.name, role: "admin" } });
  session.eventId = event.id;
  club.at.pending.length = 0;
  club.at.handed.length = 0;
  club.at.lose = false;
});

let on: Screen | null = null;
afterEach(() => {
  on?.close();
  on = null;
  vi.unstubAllGlobals();
});
afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** The card in what the page drew. */
function cardIn(node: ReactNode): ReactElement | null {
  if (Array.isArray(node)) return node.reduce<ReactElement | null>((found, n: ReactNode) => found ?? cardIn(n), null);
  if (!isValidElement(node)) return null;
  return node.type === EventDetails ? node : cardIn((node.props as { children?: ReactNode }).children);
}
/** The secretary opens Event details, with the line a link asks for already open. */
async function opens(asked?: string): Promise<Screen> {
  const card = cardIn(await EventPage({ searchParams: Promise.resolve(asked ? { open: asked } : {}) }));
  if (!card) throw new Error("the page drew no Event details card");
  return (on = await draw(createElement(EventDetails, card.props as never)));
}
/** The club's answer has come and the page is drawn again with what it holds, the card still open. */
async function redrawn(screen: Screen, asked?: string) {
  const card = cardIn(await EventPage({ searchParams: Promise.resolve(asked ? { open: asked } : {}) }));
  screen.show(createElement(EventDetails, card!.props as never));
  await settled();
}
/** Meanwhile, at the other desk. */
const meanwhile = (data: Parameters<typeof prisma.event.update>[0]["data"]) => prisma.event.update({ where: { id: ids.event }, data });
const held = () => prisma.event.findUniqueOrThrow({ where: { id: ids.event } });

/** Every door this press reached has answered, and the card has drawn what came of it. */
async function answered() {
  for (let i = 0; i < 6; i += 1) {
    const waiting = club.at.pending.splice(0);
    await act(async () => void (await Promise.allSettled(waiting)));
    await settled();
    await settled();
  }
}
async function presses(screen: Screen, words: string) {
  screen.press(saying(screen, words));
  await answered();
}
const choice = (screen: Screen, value: string) => the(screen, `the answer ${value}`, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === value);
async function picks(screen: Screen, value: string) {
  screen.fire(choice(screen, value), "onChange");
  await settled();
}
const box = (screen: Screen, label: string) => {
  const named = the(screen, `the label ${label}`, (n) => (n.nodeName === "LABEL" && n.textContent.trim() === label) || (n.nodeName === "INPUT" && n.getAttribute("aria-label") === label));
  if (named.nodeName === "INPUT") return named;
  const id = named.getAttribute("for") ?? named.props.htmlFor;
  return the(screen, label, (n) => n.nodeName === "INPUT" && n.getAttribute("id") === id);
};
/** What the card says, its line-holding spaces read as spaces. */
const says = (screen: Screen) => screen.text().split(String.fromCharCode(160)).join(" ");

/** The later press is told, naming what the club holds, and the first desk's change stands. */
function told(screen: Screen, ...named: string[]) {
  const words = says(screen);
  expect(words, "the later save is not told that it changed meanwhile").toMatch(/on another screen|since this page was opened/);
  for (const name of named) expect(words, "what the club holds now is not named").toContain(name);
  expect(words, "a save that kept nothing is called saved").not.toMatch(/saved for this event/i);
}
const saved = (screen: Screen) => {
  expect(says(screen), "it was not saved").toMatch(/saved (?:for this event|and as)/i);
  expect(says(screen)).not.toMatch(/Look again before saving|your choice was not saved/);
};

describe("the later save is told, and nothing is written over", () => {
  it("ED-1 Course: Thornwick was chosen meanwhile; Cowl Edge is not written over it, and is kept once it has been seen", async () => {
    const screen = await opens("course");
    await meanwhile({ course: names.thornwick, courseId: ids.thornwick });
    await presses(screen, `Pick ${names.cowlEdge}`);
    await presses(screen, "Save course");
    expect((await held()).courseId, "the other desk's course was written over").toBe(ids.thornwick);
    told(screen, names.thornwick);
    await presses(screen, "Save course");
    expect((await held()).courseId).toBe(ids.cowlEdge);
    saved(screen);
  });

  it("ED-1n Name: the course, the format and the days changed meanwhile stay as they are, and the course is said", async () => {
    const screen = await opens("name");
    await meanwhile({ course: names.thornwick, courseId: ids.thornwick, format: "match", startOn: "2099-06-05", endOn: "2099-06-06", dates: "Jun 5, 2099", playerCountMode: "manual", city: "Yewford" });
    await typeInto(box(screen, "Name"), `${MARK} Summer Medal`);
    await presses(screen, "Save name");
    const now = await held();
    expect(now.name, "the name was not kept").toBe(`${MARK} Summer Medal`);
    expect([now.courseId, now.format, now.startOn, now.endOn, now.playerCountMode, now.city], "a save of the name wrote over what it never showed").toEqual([ids.thornwick, "match", "2099-06-05", "2099-06-06", "manual", "Yewford"]);
    expect(says(screen)).toContain(`The course was changed to ${names.thornwick} ${ANOTHER} and is kept.`);
    expect(says(screen).match(/[Ss]aved/g), "Saved is said twice").toHaveLength(1);
  });

  it("ED-1r Result: match play was chosen meanwhile and stroke play is chosen here", async () => {
    await meanwhile({ format: "match" });
    const screen = await opens("result");
    await meanwhile({ format: "stroke" });
    await picks(screen, "stroke");
    await presses(screen, "Save choice");
    expect((await held()).format, "the club already holds what was chosen").toBe("stroke");
    saved(screen);
  });

  it("ED-1p Course, only the town typed: the street put in meanwhile stays, and so does the course", async () => {
    const screen = await opens("course");
    await meanwhile({ address: "1 Thorn Lane" });
    await typeInto(box(screen, "City"), "Zedbury St Mary");
    await presses(screen, "Save course");
    const now = await held();
    expect([now.city, now.address, now.courseId]).toEqual(["Zedbury St Mary", "1 Thorn Lane", ids.brackenholm]);
  });

  it("ED-1q Course, only the town typed: another course chosen meanwhile stays, is said, and is not something this person has to answer for", async () => {
    const screen = await opens("course");
    await meanwhile({ course: names.thornwick, courseId: ids.thornwick });
    await typeInto(box(screen, "City"), "Zedbury St Mary");
    await presses(screen, "Save course");
    const now = await held();
    expect([now.city, now.courseId], "a save of the town sent the course from this page's copy").toEqual(["Zedbury St Mary", ids.thornwick]);
    expect(says(screen)).toContain(`The course was changed to ${names.thornwick} ${ANOTHER} and is kept.`);
    expect(club.at.handed.map((h) => h.door), "the club's courses were written from this page's copy").toEqual(["saveEvent"]);
  });

  it("ED-2 Date: the days moved meanwhile", async () => {
    const screen = await opens("date");
    await meanwhile({ startOn: "2099-06-05", endOn: "2099-06-05", dates: "Jun 5, 2099" });
    await typeInto(box(screen, "First day"), "2099-07-10");
    await presses(screen, "Save date");
    expect((await held()).startOn, "the other desk's day was written over").toBe("2099-06-05");
    told(screen, "Jun 5, 2099");
    await presses(screen, "Save date");
    expect((await held()).startOn).toBe("2099-07-10");
    saved(screen);
  });

  it("ED-2t Date: the dates were marked as not settled meanwhile, and stay so", async () => {
    const screen = await opens("date");
    await meanwhile({ datesTentative: true });
    await typeInto(box(screen, "First day"), "2099-07-10");
    await presses(screen, "Save date");
    const now = await held();
    expect([now.startOn, now.datesTentative], "a day saved settled dates somebody had marked as not settled").toEqual(["2099-07-10", true]);
  });

  it("ED-3 Days: the days moved meanwhile", async () => {
    const screen = await opens("days");
    await meanwhile({ startOn: "2099-06-05", endOn: "2099-06-06", dates: "Jun 5 – 6, 2099" });
    await picks(screen, "more");
    await typeInto(box(screen, "Last day"), "2099-05-03");
    await presses(screen, "Save days");
    const now = await held();
    expect([now.startOn, now.endOn], "the other desk's days were written over").toEqual(["2099-06-05", "2099-06-06"]);
    told(screen, "Jun 5");
    await presses(screen, "Save days");
    expect((await held()).endOn).toBe("2099-05-03");
    saved(screen);
  });

  it("ED-3t Days, only \"not settled\" ticked: the event moved a week meanwhile, and it stays moved, its round with it", async () => {
    const screen = await opens("days");
    await meanwhile({ startOn: "2099-05-08", endOn: "2099-05-08", dates: "May 8, 2099", stages: { updateMany: { where: {}, data: { playedOn: "2099-05-08" } } } });
    screen.fire(the(screen, "not settled", (n) => n.nodeName === "INPUT" && n.props.type === "checkbox" && !!n.parentNode?.textContent.includes("tentative")), "onChange", { target: { checked: true } });
    await settled();
    await presses(screen, "Save days");
    const first = await held();
    expect([first.datesTentative, first.startOn], "refused for days nobody touched here").toEqual([true, "2099-05-08"]);
    saved(screen);
    expect(says(screen)).toContain(`${ANOTHER} and are kept.`);
    // And from a page read again, the days it now shows are still not this press's to send.
    await redrawn(screen, "days");
    await presses(screen, "Change Days");
    screen.fire(the(screen, "not settled", (n) => n.nodeName === "INPUT" && n.props.type === "checkbox" && !!n.parentNode?.textContent.includes("tentative")), "onChange", { target: { checked: false } });
    await settled();
    await meanwhile({ startOn: "2099-05-15", endOn: "2099-05-15", dates: "May 15, 2099", stages: { updateMany: { where: {}, data: { playedOn: "2099-05-15" } } } });
    await redrawn(screen, "days");
    await presses(screen, "Save days");
    const now = await held();
    const round = await prisma.stage.findFirstOrThrow({ where: { eventId: ids.event } });
    expect([now.datesTentative, now.startOn, now.endOn, round.playedOn], "the days this card opened with were written back, and the round with them").toEqual([false, "2099-05-15", "2099-05-15", "2099-05-15"]);
    saved(screen);
  });

  it("ED-4 Tees: Yellow was chosen meanwhile and Blue is chosen here", async () => {
    const screen = await opens("tees");
    await meanwhile({ defaultTeeId: ids.yellow });
    await picks(screen, ids.blue);
    await presses(screen, "Save tees");
    expect((await held()).defaultTeeId, "the other desk's tees were written over").toBe(ids.yellow);
    told(screen, "Yellow");
    await presses(screen, "Save tees");
    expect((await held()).defaultTeeId).toBe(ids.blue);
    saved(screen);
  });

  it("ED-5 Tees, Use the standard: Yellow was chosen meanwhile", async () => {
    await meanwhile({ defaultTeeId: ids.blue });
    const screen = await opens();
    await meanwhile({ defaultTeeId: ids.yellow });
    await presses(screen, "Use the standard for Tees");
    expect((await held()).defaultTeeId, "the other desk's tees were written over").toBe(ids.yellow);
    told(screen, "Yellow");
    await presses(screen, "Use the standard for Tees");
    expect((await held()).defaultTeeId).toBe(ids.white);
    saved(screen);
  });

  it("ED-6 Tees kept as the course's standard too: its standard was set to Yellow meanwhile and stays; the event's own are kept", async () => {
    const screen = await opens("tees");
    await prisma.course.update({ where: { id: ids.brackenholm }, data: { standingTeeId: ids.yellow } });
    await picks(screen, ids.blue);
    await picks(screen, "standard");
    await presses(screen, "Save tees");
    const standing = async () => (await prisma.course.findUniqueOrThrow({ where: { id: ids.brackenholm } })).standingTeeId;
    expect(await standing(), "the other desk's standard was written over").toBe(ids.yellow);
    expect((await held()).defaultTeeId).toBe(ids.blue);
    expect(says(screen)).toContain("The tees were saved for this event, but not as your standard.");
    expect(says(screen)).toContain("Somebody chose Yellow");
    await presses(screen, "Save tees");
    expect(await standing()).toBe(ids.blue);
  });

  it("ED-7 Other tees: a flight's own was chosen meanwhile and one set for everybody is chosen here", async () => {
    const screen = await opens("other-tees");
    await meanwhile({ teePolicy: "flight" });
    await picks(screen, "one");
    await presses(screen, "Save choice");
    expect((await held()).teePolicy, "the other desk's choice was written over").toBe("flight");
    told(screen, "A flight may play its own tees");
    await presses(screen, "Save choice");
    expect((await held()).teePolicy).toBe("one");
    saved(screen);
  });

  it("ED-8 Scores: the same answer changed meanwhile", async () => {
    await meanwhile({ scoreApproval: "players", attestBy: "all" });
    const screen = await opens("scores");
    await meanwhile({ attestBy: "marker" });
    await picks(screen, "opponent");
    await presses(screen, "Save scores");
    expect((await held()).attestBy, "the other desk's answer was written over").toBe("marker");
    told(screen, "One playing partner");
    await presses(screen, "Save scores");
    expect((await held()).attestBy).toBe("opponent");
    saved(screen);
  });

  it("ED-8k Scores: another of its answers changed meanwhile. Both stand, and the one kept is said", async () => {
    const screen = await opens("scores");
    await meanwhile({ scoreApproval: "players" });
    await picks(screen, "after");
    await presses(screen, "Save scores");
    const now = await held();
    expect([now.scoreEntryWindow, now.scoreApproval], "a save of one answer wrote over another it never changed").toEqual(["after", "players"]);
    expect(says(screen)).toContain(`${ANOTHER} and is kept.`);
    saved(screen);
  });

  it("ED-8r Scores: who signs, and when players may enter, were both changed meanwhile. Only the one chosen here is saved at the second press", async () => {
    await meanwhile({ scoreApproval: "players", attestBy: "all" });
    const screen = await opens("scores");
    await meanwhile({ attestBy: "marker", scoreEntryWindow: "after" });
    await picks(screen, "opponent");
    await presses(screen, "Save scores");
    expect((await held()).attestBy, "the other desk's answer was written over").toBe("marker");
    told(screen, "One playing partner");
    await redrawn(screen, "scores");
    await presses(screen, "Save scores");
    const now = await held();
    expect([now.attestBy, now.scoreEntryWindow], "an answer nobody changed here was written over the other desk's").toEqual(["opponent", "after"]);
    saved(screen);
  });

  it("ED-8b Scores: an answer changed and put back is not a change. The other desk's stands, and nobody is refused for it", async () => {
    await meanwhile({ scoreApproval: "players", attestBy: "all" });
    const screen = await opens("scores");
    await picks(screen, "marker");
    await picks(screen, "after");
    await meanwhile({ attestBy: "opponent" });
    await picks(screen, "all");
    await presses(screen, "Save scores");
    const now = await held();
    expect([now.scoreEntryWindow, now.attestBy], "refused for an answer put back").toEqual(["after", "opponent"]);
    saved(screen);
  });

  it("ED-9 Scores, Use the standard: the players' confirmation was chosen meanwhile", async () => {
    await meanwhile({ scoreEntryBy: "staff" });
    const screen = await opens("scores");
    await presses(screen, "Cancel");
    await meanwhile({ scoreApproval: "players" });
    await presses(screen, "Use the standard for Scores");
    const now = await held();
    expect([now.scoreEntryBy, now.scoreApproval], "the other desk's answer was written over").toEqual(["staff", "players"]);
    told(screen, "Players confirm between themselves");
    await presses(screen, "Use the standard for Scores");
    const then = await held();
    expect([then.scoreEntryBy, then.scoreApproval]).toEqual(["players", "staff"]);
    saved(screen);
  });

  it("ED-10 Leaderboard: organizers only was chosen meanwhile and anyone with the link is chosen here", async () => {
    const screen = await opens("leaderboard");
    await meanwhile({ leaderboardVisibility: "staff" });
    await picks(screen, "public");
    await presses(screen, "Save leaderboard");
    expect((await held()).leaderboardVisibility, "a board somebody had just closed was opened to everybody").toBe("staff");
    told(screen, "Organizers only");
    await presses(screen, "Save leaderboard");
    expect((await held()).leaderboardVisibility).toBe("public");
    saved(screen);
  });

  it("ED-11 Sign-in: either way in was chosen meanwhile and the code is chosen here", async () => {
    const screen = await opens("sign-in");
    await meanwhile({ playerAccess: "both" });
    screen.fire(
      the(screen, "the answer Access code", (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.parentNode?.textContent.trim() === PLAYER_ACCESS_LABEL.code),
      "onChange",
    );
    await settled();
    await presses(screen, "Save sign-in");
    expect((await held()).playerAccess, "the other desk's choice was written over").toBe("both");
    told(screen, PLAYER_ACCESS_LABEL.both);
    await presses(screen, "Save sign-in");
    expect((await held()).playerAccess).toBe("code");
    saved(screen);
  });
});

describe("after a refusal, what was never changed here is the club's", () => {
  it("ED-11r Sign-in: the way in and the weekly sign-up were both changed meanwhile, and only the way in is chosen here", async () => {
    const screen = await opens("sign-in");
    await meanwhile({ playerAccess: "both", attendanceMode: "opt-in" });
    screen.fire(the(screen, "the answer Access code", (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.parentNode?.textContent.trim() === PLAYER_ACCESS_LABEL.code), "onChange");
    await settled();
    await presses(screen, "Save sign-in");
    expect((await held()).playerAccess).toBe("both");
    await redrawn(screen, "sign-in");
    await presses(screen, "Save sign-in");
    const now = await held();
    expect([now.playerAccess, now.attendanceMode], "the weekly sign-up was turned off again").toEqual(["code", "opt-in"]);
    saved(screen);
  });

  it("ED-1s Course, entered by hand: the course, its town and its street were changed meanwhile, and only the course is entered here", async () => {
    const screen = await opens("course");
    await meanwhile({ course: names.thornwick, courseId: ids.thornwick, city: "Yewford", address: "1 Thorn Lane" });
    await presses(screen, "Enter it by hand");
    await typeInto(box(screen, "Course name"), `${MARK} Hollow Down`);
    await presses(screen, "Save course");
    expect((await held()).courseId, "the other desk's course was written over").toBe(ids.thornwick);
    await redrawn(screen, "course");
    await presses(screen, "Save course");
    const now = await held();
    expect([now.course, now.city, now.address], "the town and the street this card opened with were written back").toEqual([`${MARK} Hollow Down`, "Yewford", "1 Thorn Lane"]);
  });

  it("ED-1u Course, only the town typed, its answer lost, and another course chosen before Save is pressed again: the course stays", async () => {
    const screen = await opens("course");
    await typeInto(box(screen, "City"), "Zedbury St Mary");
    club.at.lose = true;
    await presses(screen, "Save course");
    await meanwhile({ course: names.thornwick, courseId: ids.thornwick });
    await redrawn(screen, "course");
    await presses(screen, "Save course");
    const now = await held();
    expect([now.city, now.courseId], "the course this card opened with was written back").toEqual(["Zedbury St Mary", ids.thornwick]);
  });
});

describe("nobody else about, or the person's own save", () => {
  it("ED-C each save is kept at the first press", async () => {
    const kept: string[] = [];
    const one = async (asked: string, how: (s: Screen) => Promise<void>, save: string, now: () => Promise<unknown>, wanted: unknown) => {
      const screen = await opens(asked);
      await how(screen);
      await presses(screen, save);
      expect(await now(), asked).toEqual(wanted);
      saved(screen);
      kept.push(asked);
      screen.close();
      on = null;
    };
    await one("name", (s) => typeInto(box(s, "Name"), `${MARK} Autumn Medal`), "Save name", async () => (await held()).name, `${MARK} Autumn Medal`);
    await one("date", (s) => typeInto(box(s, "First day"), "2099-07-10"), "Save date", async () => (await held()).startOn, "2099-07-10");
    await one("tees", (s) => picks(s, ids.blue), "Save tees", async () => (await held()).defaultTeeId, ids.blue);
    await one("other-tees", (s) => picks(s, "one"), "Save choice", async () => (await held()).teePolicy, "one");
    await one("scores", (s) => picks(s, "after"), "Save scores", async () => (await held()).scoreEntryWindow, "after");
    await one("leaderboard", (s) => picks(s, "public"), "Save leaderboard", async () => (await held()).leaderboardVisibility, "public");
    await one("result", (s) => picks(s, "match"), "Save choice", async () => (await held()).format, "match");
    await one("course", (s) => presses(s, `Pick ${names.thornwick}`), "Save course", async () => (await held()).courseId, ids.thornwick);
    expect(kept).toHaveLength(8);
  });

  it("ED-C2 the same card saves the same line twice, before the page is read again: its own first save is not somebody else's", async () => {
    const screen = await opens("tees");
    await picks(screen, ids.blue);
    await picks(screen, "standard");
    await presses(screen, "Save tees");
    saved(screen);
    await presses(screen, "Change Tees");
    await picks(screen, ids.yellow);
    await picks(screen, "standard");
    await presses(screen, "Save tees");
    expect([(await held()).defaultTeeId, (await prisma.course.findUniqueOrThrow({ where: { id: ids.brackenholm } })).standingTeeId]).toEqual([ids.yellow, ids.yellow]);
    saved(screen);
    await presses(screen, "Change Course");
    await presses(screen, `Pick ${names.thornwick}`);
    await presses(screen, "Save course");
    await presses(screen, "Change Course");
    await presses(screen, `Pick ${names.cowlEdge}`);
    await presses(screen, "Save course");
    expect((await held()).courseId).toBe(ids.cowlEdge);
    saved(screen);
  });

  it("ED-C3 the course changed twice before the page is read again, on an event with a card typed for its first one: the club dropped that card itself", async () => {
    await meanwhile({ course: `${MARK} Hollow Down`, courseId: null, customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(SI) });
    await prisma.eventCourse.deleteMany({ where: { eventId: ids.event } });
    const screen = await opens("course");
    await presses(screen, `Pick ${names.thornwick}`);
    await presses(screen, "Save course");
    const now = await held();
    expect([now.courseId, now.customPars], "CONTROL: the club did not drop the card with its course").toEqual([ids.thornwick, ""]);
    await presses(screen, "Change Course");
    await presses(screen, `Pick ${names.cowlEdge}`);
    await presses(screen, "Save course");
    expect((await held()).courseId, "the person's own first save was taken for somebody else's").toBe(ids.cowlEdge);
    saved(screen);
  });

  it("ED-L the answer to a save was lost, and another day is chosen over it: it is the person's own, and is kept", async () => {
    const screen = await opens("date");
    await typeInto(box(screen, "First day"), "2099-07-10");
    club.at.lose = true;
    await presses(screen, "Save date");
    expect((await held()).startOn, "CONTROL: the club kept it, and only the answer was lost").toBe("2099-07-10");
    expect(says(screen)).toContain("That may not have saved. Press Save to send it again.");
    await typeInto(box(screen, "First day"), "2099-08-14");
    await presses(screen, "Save date");
    expect((await held()).startOn).toBe("2099-08-14");
    saved(screen);
  });

  it("ED-R refused, then the page is drawn again with what the club holds: the choice is still there, and is kept at the next press", async () => {
    const screen = await opens("tees");
    await meanwhile({ defaultTeeId: ids.yellow });
    await picks(screen, ids.blue);
    await presses(screen, "Save tees");
    told(screen, "Yellow");
    await redrawn(screen, "tees");
    expect(choice(screen, ids.blue).props.checked, "the choice was lost to the page").toBe(true);
    await presses(screen, "Save tees");
    expect((await held()).defaultTeeId).toBe(ids.blue);
    saved(screen);
  });

  it("ED-P put back with Cancel, then chosen afresh over what the page shows by then: kept at the first press", async () => {
    const screen = await opens("tees");
    await picks(screen, ids.blue);
    await presses(screen, "Cancel");
    await meanwhile({ defaultTeeId: ids.yellow });
    await redrawn(screen, "tees");
    await presses(screen, "Change Tees");
    await picks(screen, ids.blue);
    await presses(screen, "Save tees");
    expect((await held()).defaultTeeId, "a choice put back was still held against the next one").toBe(ids.blue);
    saved(screen);
  });

  it("ED-F refused once, then changed again at the other desk: refused again, naming the new one", async () => {
    const screen = await opens("tees");
    await meanwhile({ defaultTeeId: ids.yellow });
    await picks(screen, ids.blue);
    await presses(screen, "Save tees");
    told(screen, "Yellow");
    await meanwhile({ defaultTeeId: null });
    await presses(screen, "Save tees");
    expect((await held()).defaultTeeId, "saying it once was taken as leave to write over anything").toBeNull();
    told(screen, "Somebody took the tees off");
    await presses(screen, "Save tees");
    expect((await held()).defaultTeeId).toBe(ids.blue);
  });
});
