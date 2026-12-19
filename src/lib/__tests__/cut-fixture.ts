import type { standInDb } from "./stand-in-db";

/**
 * TYPED-IN TOURNAMENTS WITH A CUT, over the database in memory (hunt H7, 13 Dec 2026), for the tests that press the real
 * actions on them. Every expected figure in those tests is worked by hand, from the cards and results below.
 */
type Fake = ReturnType<typeof standInDb>;
export type More = Record<string, unknown>;
export type Card = (number | null)[];

export const SECRETARY = { email: "zz@example.invalid", name: "zz staff", eventId: "e", role: "admin" };
export const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5]; // 72
const SI = [7, 15, 17, 1, 9, 5, 11, 3, 13, 8, 2, 18, 6, 14, 10, 16, 4, 12];

/** A gross card of exactly `total`, the difference from par spread one a hole from the first. */
export const round = (total: number): Card => {
  const r = [...PARS];
  const d = total - 72;
  for (let i = 0; i < Math.abs(d); i++) r[i % 18] += Math.sign(d);
  return r;
};
/** The same card as far as `holes`, and nothing after. */
export const through = (total: number, holes: number): Card => round(total).map((v, i) => (i < holes ? v : null));
export const won = (who: "A" | "B") => JSON.stringify([...Array(10).fill(who), ...Array(8).fill(null)]); // 10 and 8
export const NOT_PLAYED = JSON.stringify(Array(18).fill(null));
export const halved = JSON.stringify(Array(18).fill("H"));

export function cutFixture(fake: Fake) {
  const clear = () => {
    for (const k of Object.keys(fake.db)) fake.db[k] = [];
  };
  const base = (more: More = {}) => {
    clear();
    fake.add("Organization", { id: "o", name: "zz club" });
    fake.add("Course", { id: "c1", organizationId: "o", name: "zz one", pars: JSON.stringify(PARS), yards: JSON.stringify(new Array(18).fill(350)), strokeIndex: JSON.stringify(SI) });
    fake.add("Event", {
      id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", startOn: "2026-06-06", endOn: "2026-06-08", format: "stroke", course: "zz one",
      city: "", address: "", regDeadline: "", shareToken: "zz", status: "live", launchedAt: new Date("2026-06-01"), courseId: "c1", createdAt: new Date("2026-12-12"), ...more,
    });
    fake.add("EventCourse", { eventId: "e", courseId: "c1" });
    fake.add("Account", { eventId: "e", email: SECRETARY.email, name: SECRETARY.name, role: "admin" });
  };
  const stage = (id: string, position: number, more: More = {}) =>
    fake.add("Stage", { id, eventId: "e", position, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", handicapAllowance: 100, courseId: "c1", ...more });
  const flight = (id: string, name: string, position: number) => fake.add("Group", { id, eventId: "e", name, position });
  const player = (id: string, seed: number, more: More = {}) =>
    fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap: 0, seed, email: `${id}@example.invalid`, memberId: `m-${id}`, status: "confirmed", ...more });
  const card = (stageId: string, playerId: string, strokes: Card, status = "approved") => {
    fake.db.Scorecard = (fake.db.Scorecard ?? []).filter((c) => !(c.stageId === stageId && c.playerId === playerId));
    return fake.add("Scorecard", { eventId: "e", stageId, playerId, strokes: JSON.stringify(strokes), status });
  };
  const set = (model: string, id: string, more: More) => Object.assign(fake.db[model].find((r) => r.id === id)!, more);
  const row = (model: string, id: string) => fake.db[model].find((r) => r.id === id)!;
  const holders = (stageId: string) => (fake.db.Scorecard ?? []).filter((c) => c.stageId === stageId).map((c) => c.playerId as string).sort();
  const matches = (stageId: string) => (fake.db.Match ?? []).filter((m) => m.stageId === stageId);
  const inMatches = (stageId: string) => [...new Set(matches(stageId).flatMap((m) => [m.playerAId as string, m.playerBId as string]))].sort();
  /** The side matches of a round, each as the two sides in order, so a pairing counts once whichever way it was drawn. */
  const sidesMeeting = (stageId: string) => matches(stageId).map((m) => [m.teamAId, m.teamBId].sort().join(" v ")).sort();

  /** A committee correction of the rounds, open now. */
  const correcting = () =>
    set("Event", "e", { correctionScope: "rounds", correctionBy: "zz", correctionReason: "zz", correctionUntil: new Date(Date.now() + 3_600_000) });

  /** A match between every pair of `ids`, won 10 and 8 by the one named earlier: the first has all the points, the next one win fewer. */
  const roundRobin = (stageId: string, groupId: string, ids: string[]) => {
    let n = 0;
    ids.forEach((a, i) =>
      ids.slice(i + 1).forEach((b) =>
        fake.add("Match", { id: `${stageId}${a}${b}`, eventId: "e", stageId, groupId, round: ++n, playerAId: a, playerBId: b, holes: won("A"), scoreStatus: "approved" }),
      ),
    );
  };

  /** TWO GROUPS OF FIVE, every match played: a1 4 points, a2 3, a3 2, a4 1, a5 0, and the same in B. Then a round with a cut. */
  const twoGroups = (next: More) => {
    base({ format: "match" });
    flight("GA", "A", 0);
    flight("GB", "B", 1);
    stage("r1", 0, { type: "Round Robin", format: "Match Play", scoringBasis: "net" });
    stage("r2", 1, { cutEnabled: true, cutScope: "perFlight", cutMode: "count", cutCount: 2, cutTies: "ties", ...next });
    const [A, B] = ["a", "b"].map((k) => [1, 2, 3, 4, 5].map((n) => `${k}${n}`));
    A.forEach((p, i) => player(p, i + 1, { groupId: "GA" }));
    B.forEach((p, i) => player(p, i + 6, { groupId: "GB" }));
    roundRobin("r1", "GA", A);
    roundRobin("r1", "GB", B);
  };

  /** Four sides of two, m0+n0 to m3+n3, the same in both rounds: each round its own rows, or one set for the tournament. */
  const fourSides = (r1: More, r2: More, rows: "a set each" | "one set" = "a set each") => {
    base({ format: "match" });
    flight("GA", "A", 0);
    stage("r1", 0, { scoringBasis: "net", ...r1 });
    stage("r2", 1, { scoringBasis: "net", ...r2 });
    for (let i = 0; i < 4; i++) {
      player(`m${i}`, i * 2 + 1, { groupId: "GA" });
      player(`n${i}`, i * 2 + 2, { groupId: "GA" });
      for (const s of rows === "one set" ? [""] : ["r1", "r2"]) {
        fake.add("Team", { id: `${s}t${i}`, eventId: "e", stageId: s || null, name: `zz side ${i}`, seed: i + 1 });
        ["m", "n"].forEach((k, position) => fake.add("TeamMember", { teamId: `${s}t${i}`, playerId: `${k}${i}`, position }));
      }
    }
  };
  /** Six matches between the four sides. Played: the lower number wins each 10 and 8, so 3, 2, 1 and 0 points. */
  const sideMatches = (stageId: string, prefix: string, played: boolean) => {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        fake.add("Match", {
          id: `${stageId}m${i}${j}`, eventId: "e", stageId, groupId: "GA", round: ++n, teamAId: `${prefix}t${i}`, teamBId: `${prefix}t${j}`,
          playerAId: "", playerBId: "", holes: played ? won("A") : NOT_PLAYED, scoreStatus: played ? "approved" : "pending",
        });
      }
    }
  };

  return { clear, base, stage, flight, player, card, set, row, holders, matches, inMatches, sidesMeeting, correcting, roundRobin, twoGroups, fourSides, sideMatches };
}
