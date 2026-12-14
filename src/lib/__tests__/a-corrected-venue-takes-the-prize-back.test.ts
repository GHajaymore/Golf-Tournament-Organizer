import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * WHERE A MATCH WAS PLAYED, CORRECTED UNDER A PRIZE ALREADY GIVEN (the join of #1775 and #1776, 14 Dec 2026).
 *
 * A net match is won hole by hole off the stroke index of the course it was played on. Saying it was played somewhere else
 * works the result again from the cards, and that can change who won; the prize given on the old result is then asked about
 * again, as after a corrected score (Rule 20.2e(2)). Each side of the join was right alone: one worked the result again and
 * knew no prizes, the other took prizes back at every score door and did not know this one.
 *
 * ON PAPER. Ann plays off 0 and Bea off 1, so Bea has one stroke, on the hole of stroke index 1.
 *   Ann: 4 on every hole.   Bea: 4 on every hole but the 2nd, a 5.
 *   At home index 1 is the 1st:  Bea's 4 is a net 3 and wins the 1st, Ann wins the 2nd. All square.
 *   Away index 1 is the 2nd:     Bea's 5 there is a net 4, a half. Every hole halved.
 *   Over the water index 1 is the 3rd: Ann wins the 2nd, Bea the 3rd.
 *   At the twin course index 1 is the 1st again: the same eighteen holes as at home.
 *
 * Pressed over a database in memory.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ role: "admin" }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<object>()),
  getSession: async () =>
    who.role === "admin"
      ? { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" }
      : { userId: "b", name: "zz Bea", email: "bea@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o" },
}));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setMatchCourse } = await import("@/app/actions/courses");

type Row = Record<string, unknown>;
const FOURS = new Array<number>(18).fill(4);
/** A card whose hardest hole is `first` (1-18), the rest in order after it. */
const indexFrom = (first: number) => FOURS.map((_, i) => ((i - (first - 1) + 18) % 18) + 1);
const halvedBut = (won: Record<number, "A" | "B">) => FOURS.map((_, i) => won[i + 1] ?? "H");
const match = () => (fake.db.Match as Row[])[0];
const prizes = () => (fake.db.Prize as Row[]).map((p) => p.winnerId);
const lines = () => (fake.db.AuditLog ?? []).filter((l) => l.action === "prize.confirm-again").map((l) => `${l.actor}: ${l.detail}`);

beforeEach(() => {
  who.role = "admin";
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", format: "match", course: "zz home", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", launchedAt: new Date("2026-06-01T00:00:00Z"), scoreEntryBy: "players", courseId: "home",
    customPars: JSON.stringify(FOURS), customStrokeIndex: JSON.stringify(indexFrom(1)),
  });
  for (const [id, first] of [["home", 1], ["away", 2], ["water", 3], ["twin", 1]] as const) {
    fake.add("Course", { id, organizationId: "o", name: `zz ${id}`, city: "", pars: JSON.stringify(FOURS), yards: "[]", strokeIndex: JSON.stringify(indexFrom(first)) });
    fake.add("EventCourse", { eventId: "e", courseId: id });
  }
  for (const [i, id] of ["ann", "bea"].entries()) fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: i, seed: i + 1, email: `${id}@example.invalid` });
  fake.add("Stage", { id: "s", eventId: "e", position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "net", scoreInput: "cards" });
  fake.add("Match", { id: "m", eventId: "e", stageId: "s", groupId: "", round: 1, playerAId: "ann", playerBId: "bea", holes: JSON.stringify(halvedBut({ 1: "B", 2: "A" })), scoreStatus: "confirmed" });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "A", strokes: JSON.stringify(FOURS) });
  fake.add("MatchScorecard", { eventId: "e", matchId: "m", slot: "B", strokes: JSON.stringify([4, 5, ...FOURS.slice(2)]) });
  fake.add("Prize", { eventId: "e", position: 1, category: "Winner", winnerId: "ann" });
  fake.add("Prize", { eventId: "e", position: 2, category: "Nearest the pin", winnerId: "ann" });
});

describe("a match's venue corrected after the prizes were given", () => {
  it.each([
    ["away", halvedBut({})],
    ["water", halvedBut({ 2: "A", 3: "B" })],
  ])("played at %s: the holes are worked again and the winner is asked about again; what was measured on the course stays", async (course, holes) => {
    expect(await setMatchCourse("m", course)).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ courseId: course, holes: JSON.stringify(holes), scoreStatus: "pending" });
    expect(prizes()).toEqual([null, "ann"]);
    expect(lines()).toEqual(["zz Sec: Winner: ann, until a score was corrected. Confirm the winner again."]);
  });

  it("by a player in the match, it is said in her name", async () => {
    who.role = "player";
    // A player corrects her own match only until it is signed off.
    match().scoreStatus = "pending";
    expect(await setMatchCourse("m", "away")).toMatchObject({ ok: true });
    expect(prizes()).toEqual([null, "ann"]);
    expect(lines()).toEqual(["zz Bea: Winner: ann, until a score was corrected. Confirm the winner again."]);
  });

  it("a match conceded keeps its concession and the day of it: the holes move, and nobody has won them", async () => {
    const settled = new Date("2026-06-06T15:00:00Z");
    Object.assign(match(), { forfeitedBy: "bea", scoredAt: settled });
    expect(await setMatchCourse("m", "away")).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ courseId: "away", holes: JSON.stringify(halvedBut({})), forfeitedBy: "bea", scoredAt: settled });
  });

  it("CONTROL: a course whose strokes fall on the same holes moves the venue and nothing else", async () => {
    expect(await setMatchCourse("m", "twin")).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ courseId: "twin", holes: JSON.stringify(halvedBut({ 1: "B", 2: "A" })), scoreStatus: "confirmed" });
    expect(prizes()).toEqual(["ann", "ann"]);
    expect(lines()).toEqual([]);
  });

  it("CONTROL: a result somebody tapped is not worked again, so the prize on it stands", async () => {
    match().holes = JSON.stringify(halvedBut({ 5: "A" }));
    expect(await setMatchCourse("m", "away")).toMatchObject({ ok: true });
    expect(match()).toMatchObject({ courseId: "away", holes: JSON.stringify(halvedBut({ 5: "A" })) });
    expect(prizes()).toEqual(["ann", "ann"]);
  });
});
