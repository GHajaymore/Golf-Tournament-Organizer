import { describe, it, expect, beforeEach, vi } from "vitest";

/**
 * WHO MAY RUN A GROUP'S GAME ONCE A REDRAW HAS KEPT IT (A2.5; Security Lead S1, 8 Dec 2026) — the branch of
 * `requirePotAccess` that reads `SideGame.offeredTo`, answered without a database.
 *
 * The real rows are `a-kept-group-game-is-run-by-its-own-people.audit.test.ts`, which presses the doors
 * themselves; it needs migration A057 applied, so this file is the part that runs on every machine. The
 * database is a small in-memory stand-in that answers the four questions the rule asks (the round, the
 * caller's entry, the stakes under the name, the games kept under it) by the same filters, including the
 * `NOT: { offeredTo: { isEmpty: true } }` the rule sends.
 *
 * The draw after the redraw: Group 1 Ann, Cat, Eve; Group 2 Bea, Dot, Fay. "Group 3" (Eve and Fay) is gone
 * and its game kept them; "Group 2" was Cat and Dot, and its game kept them. Worked from the security
 * finding: only staff, a confirmed stake, or the kept people may run a kept game.
 */

type Game = { stageId: string; groupKey: string; offeredTo: string[]; entrants: Array<{ playerId: string; confirmed: boolean }> };
const db = vi.hoisted(() => ({
  session: null as null | { eventId: string; email: string; viewRole: string },
  games: [] as Game[],
  sheet: "",
  players: [] as Array<{ id: string; email: string }>,
}));

vi.mock("@/lib/auth", () => ({ getSession: async () => db.session }));
vi.mock("@/lib/services/club-archive", () => ({ archiveRefusalFor: async () => null }));
vi.mock("@/lib/db", () => {
  const confirmedOnly = (g: Game) => ({ entrants: g.entrants.filter((e) => e.confirmed).map((e) => ({ playerId: e.playerId })) });
  return {
    prisma: {
      stage: {
        findUnique: async () => ({ eventId: "ev", teeSheet: db.sheet }),
      },
      player: {
        findFirst: async ({ where }: { where: { email?: { equals: string } } }) =>
          db.players.find((p) => p.email === where.email?.equals.toLowerCase()) ?? null,
      },
      skinsPot: { findMany: async () => [] },
      sideGame: {
        findMany: async ({ where, select }: { where: { stageId: string; groupKey: string; NOT?: { offeredTo?: { isEmpty?: boolean } } }; select: Record<string, unknown> }) =>
          db.games
            .filter((g) => g.stageId === where.stageId && g.groupKey === where.groupKey)
            .filter((g) => (where.NOT?.offeredTo?.isEmpty ? g.offeredTo.length > 0 : true))
            .map((g) => (select.offeredTo ? { offeredTo: g.offeredTo } : confirmedOnly(g))),
      },
    },
  };
});

const { requirePotAccess } = await import("@/lib/services/game-access");

const WHO = ["ann", "bea", "cat", "dot", "eve", "fay"] as const;
type Who = (typeof WHO)[number];
const as = (w: Who | "staff") => {
  db.session = w === "staff" ? { eventId: "ev", email: "zz-staff@example.invalid", viewRole: "admin" } : { eventId: "ev", email: `zz-${w}@example.invalid`, viewRole: "player" };
};
const may = async (w: Who | "staff", key: string) => {
  as(w);
  return (await requirePotAccess("st", key)).ok;
};

beforeEach(() => {
  db.players = WHO.map((w) => ({ id: w, email: `zz-${w}@example.invalid` }));
  db.sheet = JSON.stringify({
    savedAt: "2026-12-08T12:00:00.000Z",
    startType: "tee",
    groups: [
      { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ["ann", "cat", "eve"] },
      { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: ["bea", "dot", "fay"] },
    ],
  });
  db.games = [
    { stageId: "st", groupKey: "Group 3", offeredTo: ["eve", "fay"], entrants: [] },
    { stageId: "st", groupKey: "Group 2", offeredTo: ["cat", "dot"], entrants: [] },
  ];
});

describe("Group 3 is gone from the sheet and its game kept Eve and Fay", () => {
  it("Ann, in the field but never in it, may not run it", async () => {
    expect(await may("ann", "Group 3")).toBe(false);
  });
  it("Eve and Fay may; so may staff", async () => {
    expect(await may("eve", "Group 3")).toBe(true);
    expect(await may("fay", "Group 3")).toBe(true);
    expect(await may("staff", "Group 3")).toBe(true);
  });
});

describe("Group 2 is re-peopled and its game kept Cat and Dot", () => {
  it("Bea, new to the group on the sheet, may not run it", async () => {
    expect(await may("bea", "Group 2")).toBe(false);
  });
  it("Cat, moved to Group 1, may still run it; Dot may", async () => {
    expect(await may("cat", "Group 2")).toBe(true);
    expect(await may("dot", "Group 2")).toBe(true);
  });
  it("once ticked In (a confirmed stake), Bea may", async () => {
    db.games[1].entrants.push({ playerId: "bea", confirmed: true });
    expect(await may("bea", "Group 2")).toBe(true);
  });
  it("an ask that nobody has ticked is not standing", async () => {
    db.games[1].entrants.push({ playerId: "bea", confirmed: false });
    expect(await may("bea", "Group 2")).toBe(false);
  });
});

describe("controls: a game nobody kept is answered by the sheet, as before", () => {
  it("Group 2 unkept: Bea (in it now) may, Ann (not) may not", async () => {
    db.games = [{ stageId: "st", groupKey: "Group 2", offeredTo: [], entrants: [] }];
    expect(await may("bea", "Group 2")).toBe(true);
    expect(await may("ann", "Group 2")).toBe(false);
  });
  it("an ad-hoc name nobody is in: anyone in the field may start it", async () => {
    db.games = [];
    expect(await may("ann", "the six of us")).toBe(true);
  });
});
