import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cupField, cupProgress, playerRecords, stars, type ReportMatch } from "@/lib/domain/final-report";

/**
 * THE CUP'S FINAL REPORT NAMES THE RIGHT PLAYER (H10-2 and H10-8, 18 Dec 2026), through the real `cupBoard` and
 * `finalReport` on the in-memory database, every result tapped in through the phones' own writer (`writeTappedHoles`).
 * Two invented teams of six, two sessions of six singles: 12 points, so 6½ wins.
 *
 * H10-2: the report named the match that stands where the total passed 6½ in the LINEUP's order. Matches do not finish in
 *        the order they go off, and the order they did finish in is not kept (`Match.scoredAt` is when a result was last
 *        saved). So a player is named only where his match alone scored for his team in the session that won the cup.
 * H10-8: two players of one name on a team were added up as one man, with both men's matches against his name.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const { finalReport } = await import("@/lib/services/final-report");
const { writeTappedHoles } = await import("@/lib/services/tapped-holes-write");

type Row = Record<string, unknown>;
type Hole = "A" | "B" | "H" | null;
const times = (n: number, h: Hole) => Array<Hole>(n).fill(h);
/** Five up after five, halved from there: five up with four to play is 5&4 (Rule 3.2a(3)). */
const FIVE_AND_FOUR = (by: "A" | "B"): Hole[] => [...times(5, by), ...times(9, "H"), ...times(4, null)];
const SIX = [1, 2, 3, 4, 5, 6];
const clock = (at: string) => vi.setSystemTime(new Date(at));

afterEach(() => void vi.useRealTimers());
beforeEach(() => {
  // Only the date: the writer says when a result was saved, and no test says it for him.
  vi.useFakeTimers({ toFake: ["Date"] });
  clock("2026-12-12T12:00:00Z");
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz cup club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz cup", dates: "", format: "match", course: "zz", city: "", address: "", regDeadline: "",
    shareToken: "zz", status: "live", shape: "tournament", createdAt: new Date("2026-12-12T10:00:00Z"),
  });
  for (const [i, t] of ["A", "B"].entries()) {
    fake.add("Group", { id: t, eventId: "e", name: t === "A" ? "zz Aces" : "zz Blues", position: i });
    for (const n of SIX) {
      fake.add("Player", { id: `${t}${n}`, eventId: "e", name: `zz ${t}${n}`, email: `zz-${t}${n}@example.invalid`, handicap: 0, seed: i * 6 + n, status: "confirmed", groupId: t });
    }
  }
  for (const [position, description] of ["Saturday singles", "Sunday singles"].entries()) {
    const id = `s${position + 1}`;
    fake.add("Stage", { id, eventId: "e", position, type: "Team Session", format: "Match Play", description, holes: 18, lineupPublished: true });
    for (const n of SIX) {
      fake.add("Match", { id: `${id}m${n}`, eventId: "e", stageId: id, groupId: "A", round: n - 1, playerAId: `A${n}`, playerBId: `B${n}`, holes: "[]" });
    }
  }
});

const match = (session: string, n: number) => fake.db.Match.find((m: Row) => m.id === `${session}m${n}`)!;
const tap = async (session: string, n: number, sent: Hole[]) => {
  const read = JSON.parse(String(match(session, n).holes)) as Hole[];
  const saved = await writeTappedHoles({ eventId: "e", matchId: `${session}m${n}`, holes: 18, firstHole: 1, read, sent, seen: null, mayBePartial: true, enteredBy: { name: "zz marker", playerId: "A1" }, terms: { cup: true, clock: false }, by: "player" });
  expect(saved).toMatchObject({ ok: true });
};
/** Match `n` of a session, won 5&4. */
const finish = (session: string, n: number, by: "A" | "B") => tap(session, n, FIVE_AND_FOUR(by));
const all = async (session: string, by: (n: number) => "A" | "B") => {
  for (const n of SIX) await finish(session, n, by(n));
};
/** Saturday: the Aces win matches 1, 3, 4 and 5, the Blues 2 and 6. Four points to two. */
const saturday = () => all("s1", (n) => (n === 2 || n === 6 ? "B" : "A"));
const clinch = async () => (await finalReport("e"))!.progress.clinch;

describe("who clinched the cup", () => {
  it("several of Sunday's matches scored for the Aces: the session and the team are named, and no player", async () => {
    await saturday();
    // Sunday, 4-2 up and 6½ wanted. Match 6 is home first (5-2), then match 5 (6-2), then match 4: 7-2, and the cup.
    await finish("s2", 6, "A");
    await finish("s2", 5, "A");
    expect(await clinch(), "CONTROL: six points is not six and a half").toBe("");
    await finish("s2", 4, "A");
    const said = "Sunday singles clinched it for zz Aces.";
    expect(await clinch()).toBe(said);
    // The other three come in after the cup is won. Nothing about who won it has changed.
    for (const n of [1, 2, 3]) await finish("s2", n, "A");
    expect(await clinch()).toBe(said);
  });

  it("one man alone scored for his team in the session that won it: he is named, with his margin", async () => {
    await all("s1", () => "A"); // Six points to none: half a point short.
    expect(await clinch(), "CONTROL: Saturday did not win it").toBe("");
    await all("s2", (n) => (n === 4 ? "A" : "B"));
    expect(await clinch()).toBe("zz A4 clinched it for zz Aces in Sunday singles, 5&4.");
  });

  it("a match put right the day after it was won is saved again, and the cup is clinched by whoever clinched it before", async () => {
    await saturday();
    clock("2026-12-13T12:00:00Z");
    await all("s2", () => "A");
    const before = await clinch();
    const saved = match("s2", 1).scoredAt as Date;
    // Match 1's holes 5 and 6 were tapped the wrong way round. Still five up with four to play.
    clock("2026-12-14T09:00:00Z");
    await tap("s2", 1, [...times(4, "A"), "H", "A", ...times(8, "H"), ...times(4, null)]);
    expect((match("s2", 1).scoredAt as Date).getTime(), "CONTROL: the result now says Monday").toBeGreaterThan(saved.getTime());
    expect(await clinch()).toBe(before);
    expect(before).toBe("Sunday singles clinched it for zz Aces.");
  });
});

describe("two players of one name", () => {
  it("each have their own record, their own stars line, and are two in the field", async () => {
    for (const p of fake.db.Player) if (p.id === "A1" || p.id === "A2") p.name = "zz Pat Same";
    await saturday();
    await all("s2", () => "A");
    const r = (await finalReport("e"))!;
    // A1 won both his matches. A2 lost on Saturday and won on Sunday: one point from two.
    expect(r.records.A.filter((x) => x.name === "zz Pat Same").map((x) => [x.id, x.points, x.played])).toEqual([["A1", 2, 2], ["A2", 1, 2]]);
    expect(r.records.most, "nobody played more than twice").toBe(2);
    expect(r.stars.filter((s) => s.name === "zz Pat Same").map((s) => [s.id, s.played, s.how])).toEqual([
      ["A1", 2, ["Saturday singles 5&4", "Sunday singles 5&4"]],
    ]);
    expect(r.facts.find((f) => f.label === "Field")?.value).toBe("12 players, 6 a side");
  });
});

describe("the arithmetic by itself", () => {
  const W = (a: string, points: [number, number]): ReportMatch => ({ a: [a], b: ["zz B"], points, final: true, label: "2&1" });

  it("the one match that gave the side anything is named; with two, or a win and a half, none is", () => {
    const by = (...points: [number, number][]) => [{ name: "Singles", matches: points.map((p, i) => W(`zz A${i + 1}`, p)) }];
    expect(cupProgress(by([0, 1], [1, 0], [0, 1]), 1).clinch?.match?.a).toEqual(["zz A2"]);
    expect(cupProgress(by([1, 0], [1, 0], [0, 1]), 2).clinch).toMatchObject({ by: "A", session: "Singles", match: null });
    expect(cupProgress(by([1, 0], [0.5, 0.5]), 1.5).clinch, "a half counts").toMatchObject({ by: "A", match: null });
  });

  it("a match with no ids is still kept by name, and the same id in two sessions is one player", () => {
    const named = [{ name: "Singles", matches: [W("zz A1", [1, 0]), W("zz A1", [1, 0])] }];
    expect(playerRecords(named).filter((r) => r.side === "A")).toEqual([{ name: "zz A1", side: "A", played: 2, points: 2 }]);
    const byId = [
      { name: "Four-balls", matches: [{ ...W("zz A1", [1, 0]), aIds: ["p1"], bIds: ["q1"] }] },
      { name: "Singles", matches: [{ ...W("zz A1", [1, 0]), aIds: ["p1"], bIds: ["q2"] }] },
    ];
    expect(cupField(byId)).toEqual({ A: 1, B: 2 });
    expect(stars(byId).map((s) => [s.id, s.played])).toEqual([["p1", 2]]);
  });
});
