import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * A CLUB SAYS ONCE WHICH TEES A COURSE IS PLAYED FROM (RD-04; Golf Pro's ruling GP-2, 8 Dec 2026).
 *
 * Every case is the ruling's, not the code's. A standing set is a DECISION: kept per course, on that course, rated, and
 * not the women's. When it stops being any of those the club is ASKED, never handed the first set on the card. The card
 * here is built so that each guess has its own wrong answer: Blue is first by position (what `defaultTeeFor` would
 * take), White is what the club plays, and Red is the women's set with the lowest course rating.
 *
 * The action is pressed for real over a database in memory (`stand-in-db.ts`), which knows no foreign key: that a
 * deleted set clears the answer is the database's own, and is held by `standing-tees.audit.test.ts`.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ session: null as null | Record<string, unknown> }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const { standardTeesFor, standingChoices, standingTeeRefusal, teesAnswer, womensLine, womensTeesOn } = await import("@/lib/domain/standard-tees");
const { setStandingTees } = await import("@/app/actions/standard-tees");
const { StandingTees } = await import("@/components/courses/StandingTees");
const { COURSE_KEEPER_WORDS } = await import("@/lib/domain/course-words");

const tee = (id: string, name: string, gender: string, courseRating: number, slopeRating: number, courseId = "c1") => ({ id, courseId, name, gender, courseRating, slopeRating });
const BLUE = tee("blue", "Blue", "men", 73.5, 135);
const WHITE = tee("white", "White", "any", 71.0, 128);
const RED = tee("red", "Red", "women", 70.1, 121);
const GREEN = tee("green", "Green", "any", 0, 0);
const card = (standingTeeId: string | null, tees = [BLUE, WHITE, RED, GREEN]) => ({ id: "c1", standingTeeId, tees });

describe("the one rule: the set, or ask and why", () => {
  it("is the set the club said, while it is on the course and rated", () => {
    const s = standardTeesFor(card("white"));
    expect(s).toMatchObject({ state: "set", tee: { id: "white" }, women: { id: "red" } });
  });

  it("asks a club that has never said, and never offers the first set on the card as the answer", () => {
    const s = standardTeesFor(card(null));
    expect(s).toMatchObject({ state: "ask", why: "not-said", said: "Which tees do your men play from?" });
    expect(s).not.toHaveProperty("tee");
    // One set on the card is still not an answer anybody gave.
    expect(standardTeesFor(card(null, [WHITE])).state).toBe("ask");
  });

  it.each([
    ["deleted from under it", "gone", /^Those tees are no longer on this course\. Choose the tees\.$/, "not-here"],
    ["with no rating", "green", /^The Green tees have no course rating and slope/, "unrated"],
    ["for women only", "red", /^The Red tees are rated for women only/, "women-only"],
  ])("asks again for a set %s", (_n, id, said, why) => {
    const s = standardTeesFor(card(id));
    expect(s).toMatchObject({ state: "ask", why });
    expect((s as { said: string }).said).toMatch(said);
    expect(standingTeeRefusal(card(null), id)).toMatch(said);
  });

  it("asks again for a set that is another course's, though the row was handed in", () => {
    const away = tee("away", "White", "any", 71, 128, "c2");
    const s = standardTeesFor(card("away", [BLUE, away]));
    expect(s).toMatchObject({ state: "ask", why: "not-here", said: "The White tees are no longer on this course. Choose the tees." });
  });

  it("half a rating is no rating: a slope with no course rating, and the other way about", () => {
    expect(standardTeesFor(card("h", [tee("h", "Half", "any", 0, 128)]))).toMatchObject({ state: "ask", why: "unrated" });
    expect(standardTeesFor(card("h", [tee("h", "Half", "any", 71, 0)]))).toMatchObject({ state: "ask", why: "unrated" });
  });

  it("offers only the sets it would take, in the card's order", () => {
    expect(standingChoices(card(null)).map((t) => t.id)).toEqual(["blue", "white"]);
  });
});

describe("the women's line is the women's set on the card, shown and never stored", () => {
  it("names the ladies' set: the lowest course rating of those rated for women", () => {
    const yellow = tee("yellow", "Yellow", "women", 72.4, 126);
    expect(womensTeesOn(card(null, [yellow, RED, WHITE]))?.id).toBe("red");
    expect(womensLine(card(null, [RED, WHITE]))).toBe("Women: Red, the women's tees on this card");
    // Where the card rates several, the line says how this one was picked.
    expect(womensLine(card(null, [yellow, RED, WHITE]))).toBe("Women: Red, the lowest rated of the 2 women's sets on this card");
  });

  it("says they play the same tees where the card rates none for women", () => {
    expect(womensTeesOn(card(null, [BLUE, WHITE]))).toBeNull();
    expect(womensLine(card(null, [BLUE, WHITE]))).toBe("Women: the same tees, as this card has none rated for women");
  });

  it("says so when the ladies' set has no rating", () => {
    expect(womensLine(card(null, [WHITE, tee("red", "Red", "women", 0, 0)]))).toBe("Women: Red, the women's tees on this card (not rated yet)");
  });

  it("who plays what: two sets, one name for both, none for women, and one set for the whole field", () => {
    expect(teesAnswer("own", WHITE, RED)).toBe("White for men, Red for women");
    expect(teesAnswer("own", WHITE, tee("w", "white ", "women", 73, 130)), "the women's rating of the same set").toBe("White for everyone");
    expect(teesAnswer("own", WHITE, null)).toBe("White for everyone");
    // Under one set the women's is never played (`teeIdFor`), so naming it would be false.
    expect(teesAnswer("one", WHITE, RED)).toBe("White for everyone");
  });

  it("asks about \"your men\" only where the card rates a set for women", () => {
    expect(standardTeesFor(card(null, [BLUE, WHITE]))).toMatchObject({ said: "Which tees do you play from?" });
    expect(standardTeesFor(card(null))).toMatchObject({ said: "Which tees do your men play from?" });
  });
});

const owner = { userId: "u1", email: "zz-owner@example.invalid", name: "zz Owner", role: "player", viewRole: "player", eventId: "" };
const row = (t: typeof WHITE, position: number) => ({ ...t, position });
const stored = (id = "c1") => fake.db.Course.find((c) => c.id === id)!.standingTeeId;

describe("setStandingTees, pressed", () => {
  beforeEach(() => {
    for (const k of Object.keys(fake.db)) fake.db[k] = [];
    for (const [org, user] of [["o1", "u1"], ["o2", "u2"]]) {
      fake.add("Organization", { id: org, name: `zz-std-tees ${org}`, kind: "club" });
      fake.add("User", { id: user, email: `zz-${org}@example.invalid`, name: `zz ${org}` });
      fake.add("OrganizationMember", { organizationId: org, userId: user, role: "owner" });
    }
    fake.db.User[0].email = owner.email;
    fake.add("User", { id: "u3", email: "zz-member@example.invalid", name: "zz Member" });
    fake.add("OrganizationMember", { organizationId: "o1", userId: "u3", role: "member" });
    const blank = { pars: "", yards: "", strokeIndex: "" };
    fake.add("Course", { id: "c1", organizationId: "o1", name: "zz-std-tees Larchmere", ...blank });
    fake.add("Course", { id: "c2", organizationId: "o2", name: "zz-std-tees Elsewhere", ...blank });
    [BLUE, WHITE, RED, GREEN, tee("theirs", "White", "any", 71, 128, "c2")].forEach((t, i) => fake.add("Tee", row(t, i)));
    who.session = { ...owner };
  });

  it("keeps the set the club's owner chose, and puts it back to not chosen", async () => {
    expect(await setStandingTees("c1", "white")).toEqual({ ok: true });
    expect(stored()).toBe("white");
    expect(await setStandingTees("c1", null)).toEqual({ ok: true });
    expect(stored()).toBeNull();
  });

  it.each([
    ["another club's set", "c1", "theirs", /no longer on this course/],
    ["another club's course", "c2", "theirs", /not one of your club's courses/],
    ["the women's set", "c1", "red", /women only/],
    ["a set with no rating", "c1", "green", /no course rating/],
  ])("refuses %s, in words, and keeps nothing", async (_n, course, teeId, said) => {
    const res = await setStandingTees(course, teeId);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(said);
    expect(stored("c1")).toBeNull();
    expect(stored("c2")).toBeNull();
  });

  it("refuses a member of the club, and an organizer of one event who holds no place in it", async () => {
    who.session = { ...owner, userId: "u3", email: "zz-member@example.invalid" };
    expect(await setStandingTees("c1", "white")).toEqual({ ok: false, error: COURSE_KEEPER_WORDS });
    fake.add("Event", { id: "e1", organizationId: "o1", name: "zz-std-tees event", dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: "zz" });
    who.session = { ...owner, userId: "u9", email: "zz-guest@example.invalid", role: "admin", viewRole: "admin", eventId: "e1" };
    expect(await setStandingTees("c1", "white")).toEqual({ ok: false, error: COURSE_KEEPER_WORDS });
    // And the club's owner, looking at an event they are not the organizer of, is not sent round to the club branch.
    who.session = { ...owner, eventId: "e1", role: "player" };
    expect(await setStandingTees("c1", "white")).toEqual({ ok: false, error: COURSE_KEEPER_WORDS });
    expect(stored()).toBeNull();
    // CONTROL: the same owner as that event's organizer is let through.
    who.session = { ...owner, eventId: "e1", role: "admin" };
    expect(await setStandingTees("c1", "white")).toEqual({ ok: true });
  });

  it("refuses a payload that is not two ids, before anything is read", async () => {
    for (const [c, t] of [[null, "white"], ["", "white"], ["c1", ""], ["c1", undefined], ["c1", { not: "white" }], ["c1", "x".repeat(65)]]) {
      const res = await setStandingTees(c as never, t as never);
      expect(res, JSON.stringify([c, t])).toEqual({ ok: false, error: "Those tees could not be read. Choose them again." });
    }
    who.session = null;
    await expect(setStandingTees("c1", "white")).rejects.toThrow(/Not authenticated/);
  });

  it("is drawn for each course: nothing chosen until somebody says, the women's set shown, unrated sets not offered", async () => {
    const html = async (canEdit: boolean) => renderToStaticMarkup(await StandingTees({ organizationId: "o1", canEdit }));
    const before = await html(true);
    expect(before).toContain("Tees your events start from");
    expect(before).toMatch(/<option value="" selected="">Not chosen yet<\/option>/);
    expect(before).toContain("White · 71.0 / 128");
    expect(before).not.toContain("Green ·");
    expect(before).toContain("Women: Red, the women&#x27;s tees on this card.");
    expect(before, "another club's course").not.toContain("Elsewhere");
    await setStandingTees("c1", "white");
    expect(await html(true)).toMatch(/<option value="white" selected="">/);
    // Somebody who may only read is shown the answer and no box.
    const read = await html(false);
    expect(read).not.toContain("<select");
    expect(read).toMatch(/<p[^>]*>White<\/p>/);
    // The rating is taken off the chosen set afterwards: it says why, and nothing is chosen in its place.
    fake.db.Tee.find((t) => t.id === "white")!.slopeRating = 0;
    const after = await html(true);
    expect(after).toContain("The White tees have no course rating and slope");
    expect(after).toMatch(/<option value="" selected="">Not chosen yet<\/option>/);
  });
});

describe("nothing about how a handicap is worked has moved", () => {
  it("the standing set is read by no handicap file: an event holds its own set", () => {
    const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8");
    expect(read("src", "lib", "domain", "handicap.ts")).not.toContain("standingTeeId");
    expect(read("src", "lib", "services", "handicaps.ts")).not.toContain("standingTeeId");
  });

  it("the rule is written once: no other file reads the column for itself", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== "__tests__") walk(p); }
        else if (/\.tsx?$/.test(e.name) && readFileSync(p, "utf8").includes("standingTeeId")) files.push(e.name);
      }
    };
    walk(join(process.cwd(), "src"));
    expect(files.sort()).toEqual(["standard-tees.ts", "standing-tees.ts"]);
  });
});
