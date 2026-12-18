import { beforeEach, describe, expect, it, vi } from "vitest";
import { cupField, cupProgress, playerRecords, stars, type ReportMatch } from "@/lib/domain/final-report";

/**
 * THE CUP'S FINAL REPORT NAMES THE RIGHT PLAYER (H10-2 and H10-8, 18 Dec 2026), through the real `cupBoard` and
 * `finalReport` on the in-memory database. Two invented teams of six, two sessions of six singles: 12 points, so 6½ wins.
 *
 * H10-2: the report named the match that stands where the total passed 6½ in the LINEUP's order. Matches do not finish in
 *        the order they go off; the one that clinched a cup is the one whose result took the score there.
 * H10-8: two players of one name on a team were added up as one man, with both men's matches against his name.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

const { finalReport } = await import("@/lib/services/final-report");

type Row = Record<string, unknown>;
/** Five up after five, halved from there: five up with four to play is 5&4 (Rule 3.2a(3)). */
const FIVE_AND_FOUR = (by: "A" | "B") => JSON.stringify([...Array(5).fill(by), ...Array(9).fill("H"), ...Array(4).fill(null)]);
const SIX = [1, 2, 3, 4, 5, 6];

beforeEach(() => {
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

/** Match `n` of a session finished: who won it, and when (null: no time was kept). */
const finish = (session: string, n: number, by: "A" | "B", at: string | null) =>
  Object.assign(fake.db.Match.find((m: Row) => m.id === `${session}m${n}`)!, { holes: FIVE_AND_FOUR(by), scoredAt: at ? new Date(at) : null });
/** Saturday: the Aces win matches 1, 3, 4 and 5, the Blues 2 and 6. Four points to two. */
const saturday = () => SIX.forEach((n) => finish("s1", n, n === 2 || n === 6 ? "B" : "A", `2026-12-12T1${n}:00:00Z`));
const clinch = async () => (await finalReport("e"))!.progress.clinch;

describe("who clinched the cup", () => {
  it("is the match that finished third, not the third on the list", async () => {
    saturday();
    // Sunday, 4-2 up and 6½ wanted. Match 6 is home first (5-2), then match 5 (6-2), then match 4: 7-2, and the cup.
    finish("s2", 6, "A", "2026-12-13T11:00:00Z");
    finish("s2", 5, "A", "2026-12-13T12:00:00Z");
    expect(await clinch(), "CONTROL: six points is not six and a half").toBe("");
    finish("s2", 4, "A", "2026-12-13T13:00:00Z");
    const said = "zz A4 clinched it for zz Aces in Sunday singles, 5&4.";
    expect(await clinch()).toBe(said);
    // The other three come in after the cup is won. Nothing about who won it has changed.
    for (const n of [1, 2, 3]) finish("s2", n, "A", `2026-12-13T1${3 + n}:00:00Z`);
    expect(await clinch()).toBe(said);
  });

  it("CONTROL: where they finish in the order they went off, it is the third on the list", async () => {
    saturday();
    for (const n of SIX) finish("s2", n, "A", `2026-12-13T1${n}:00:00Z`);
    expect(await clinch()).toBe("zz A3 clinched it for zz Aces in Sunday singles, 5&4.");
  });

  it("nobody is named by guess when the order was not kept: the session and the team are", async () => {
    saturday();
    for (const n of SIX) finish("s2", n, "A", n === 5 ? null : `2026-12-13T1${n}:00:00Z`);
    expect(await clinch()).toBe("Sunday singles clinched it for zz Aces.");
  });
});

describe("two players of one name", () => {
  it("each have their own record, their own stars line, and are two in the field", async () => {
    for (const p of fake.db.Player) if (p.id === "A1" || p.id === "A2") p.name = "zz Pat Same";
    saturday();
    for (const n of SIX) finish("s2", n, "A", `2026-12-13T1${n}:00:00Z`);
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
  const W = (a: string, points: [number, number], finishedAt: number | null): ReportMatch => ({ a: [a], b: ["zz B"], points, final: true, label: "2&1", finishedAt });

  it("one time for the whole list (results typed together) is no order; but the one match that gave the point is certain", () => {
    const together = [W("zz A1", [1, 0], 5), W("zz A2", [1, 0], 5), W("zz A3", [0, 1], 5)];
    expect(cupProgress([{ name: "Singles", matches: together }], 2).clinch).toMatchObject({ by: "A", match: null });
    const one = [W("zz A1", [0, 1], null), W("zz A2", [1, 0], null), W("zz A3", [0, 1], null)];
    expect(cupProgress([{ name: "Singles", matches: one }], 1).clinch?.match?.a).toEqual(["zz A2"]);
  });

  it("a match with no ids is still kept by name, and the same id in two sessions is one player", () => {
    const named = [{ name: "Singles", matches: [W("zz A1", [1, 0], 1), W("zz A1", [1, 0], 2)] }];
    expect(playerRecords(named).filter((r) => r.side === "A")).toEqual([{ name: "zz A1", side: "A", played: 2, points: 2 }]);
    const byId = [
      { name: "Four-balls", matches: [{ ...W("zz A1", [1, 0], 1), aIds: ["p1"], bIds: ["q1"] }] },
      { name: "Singles", matches: [{ ...W("zz A1", [1, 0], 2), aIds: ["p1"], bIds: ["q2"] }] },
    ];
    expect(cupField(byId)).toEqual({ A: 1, B: 2 });
    expect(stars(byId).map((s) => [s.id, s.played])).toEqual([["p1", 2]]);
  });
});
