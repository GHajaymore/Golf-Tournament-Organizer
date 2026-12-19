import { standInDb } from "./stand-in-db";

type Row = Record<string, unknown>;

/**
 * A TEAM CUP WITHOUT A DATABASE: the in-memory one, and the two things a cup needs of a real one, a side made WITH its
 * players and the cascades from Team and Match. `setUpCup` puts two invented teams of six in it, Aces (A1 to A6) and Blues
 * (B1 to B6), and three sessions: s1 Foursomes, s2 Four-Ball, s3 singles.
 */
export function cupDb() {
  const fake = standInDb();
  type Ops = Record<string, (a: Row) => Promise<Row>>;
  const keepOnly = (child: string, fk: string, parent: string) => {
    const ids = new Set((fake.db[parent] ?? []).map((r) => r.id));
    fake.db[child] = (fake.db[child] ?? []).filter((r) => ids.has(r[fk]));
  };
  const wrapped: object = new Proxy(fake.prisma, {
    get: (real, k: string) => {
      const all = real as Record<string, unknown>;
      if (k === "$transaction") {
        const run = all.$transaction as (x: unknown) => Promise<unknown>;
        return async (x: unknown) => run(typeof x === "function" ? () => (x as (t: unknown) => unknown)(wrapped) : x);
      }
      if (k !== "team" && k !== "match") return all[k];
      return new Proxy(all[k] as object, {
        get: (table, op: string) => {
          const f = (table as Ops)[op];
          if (k === "team" && op === "create") {
            return async (a: { data: Row }) => {
              const { members, ...data } = a.data as Row & { members?: { create: Row[] } };
              const team = await f({ ...a, data });
              for (const m of members?.create ?? []) fake.add("TeamMember", { teamId: team.id, ...m });
              return team;
            };
          }
          if (op !== "delete" && op !== "deleteMany") return f;
          return async (a: Row) => {
            const gone = await f(a);
            keepOnly("TeamMember", "teamId", "Team");
            keepOnly("TeamScorecard", "teamId", "Team");
            keepOnly("MatchScorecard", "matchId", "Match");
            return gone;
          };
        },
      });
    },
  });
  return { db: fake.db, add: fake.add, hooks: fake.hooks, prisma: wrapped };
}

export function setUpCup(fake: { db: Record<string, Row[]>; add: (m: string, r: Row) => Row }, event: Row = {}) {
  for (const k of Object.keys(fake.db)) fake.db[k] = [];
  fake.add("Organization", { id: "o", name: "zz cup club", kind: "club" });
  fake.add("Event", {
    id: "e", organizationId: "o", name: "zz cup", dates: "", format: "match", course: "zz", city: "", address: "", regDeadline: "", shareToken: "zz",
    status: "draft", shape: "tournament", customPars: JSON.stringify(Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    createdAt: new Date("2026-12-12T10:00:00Z"), ...event,
  });
  for (const [i, team] of ["A", "B"].entries()) {
    fake.add("Group", { id: team, eventId: "e", name: team === "A" ? "Aces" : "Blues", position: i });
    for (let p = 1; p <= 6; p += 1) {
      const id = `${team}${p}`;
      fake.add("Member", { id: `m${id}`, organizationId: "o", name: id, email: `${id}@example.invalid` });
      fake.add("Player", { id, eventId: "e", memberId: `m${id}`, name: id, email: `${id}@example.invalid`, handicap: 0, seed: i * 6 + p, status: "confirmed", groupId: team });
    }
  }
  for (const [i, s] of [
    { id: "s1", format: "Foursomes", description: "Foursomes" },
    { id: "s2", format: "Four-Ball", description: "Four-balls" },
    { id: "s3", format: "Match Play", description: "Singles" },
  ].entries()) {
    fake.add("Stage", { eventId: "e", position: i, type: "Team Session", holes: 18, scoringBasis: "net", matchKeptBy: "holes", scoreInput: "hole-results", ...s });
  }
}

/** Twelve matches: three foursomes, three four-balls, six singles. */
export const LINEUP: Record<string, string[][][]> = {
  s1: [[["A1", "A2"], ["B1", "B2"]], [["A3", "A4"], ["B3", "B4"]], [["A5", "A6"], ["B5", "B6"]]],
  s2: [[["A1", "A3"], ["B1", "B3"]], [["A2", "A5"], ["B2", "B5"]], [["A4", "A6"], ["B4", "B6"]]],
  s3: [1, 2, 3, 4, 5, 6].map((n) => [[`A${n}`], [`B${n}`]]),
};

/** Aces five up with four to play: 5&4 (Rule 3.2a(3)). */
export const FIVE_AND_FOUR: (string | null)[] = [..."AAAAAHHHHHHHHH", null, null, null, null];
