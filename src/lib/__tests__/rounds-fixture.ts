import type { standInDb } from "./stand-in-db";

/**
 * AN EVENT OF SEVERAL ROUNDS over the database in memory (`stand-in-db.ts`): two courses whose every hole is written down,
 * players whose strokes are worked below, and cards built as "par plus so many, one a hole", so a round's gross, net and
 * Stableford are each a sum a reader can do in their head. For the tests of a total over several rounds.
 */
export type Card = (number | null)[];
/** Par 36 + 35 = 71. */
export const ONE = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
/** Par 36 + 36 = 72. */
export const TWO = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const SI = [7, 15, 17, 1, 9, 5, 11, 3, 13, 8, 2, 18, 6, 14, 10, 16, 4, 12];
export const CLOSED = new Date("2026-06-06T18:00:00Z");

/**
 * Indexes, and what each plays off on course one (rating 70.2, slope 125, par 71), worked by hand at 95%:
 *   SCRATCH 0.64  0.64 x 125/113 - 0.8 = -0.09, x .95 = -0.09: plays off 0
 *   FIVE    5.6   5.6 x 125/113 - 0.8 = 5.39, x .95 = 5.13: plays off 5
 *   TWENTY1 20.9  20.9 x 125/113 - 0.8 = 22.32, x .95 = 21.20: plays off 21
 */
export const SCRATCH = 0.64;
export const FIVE = 5.6;
export const TWENTY1 = 20.9;

/** Par plus `f` strokes over the front nine and `b` over the back, one a hole from the start of that nine. */
export const c = (pars: readonly number[], f: number, b = 0): Card => {
  const r = [...pars];
  for (let i = 0; i < Math.abs(f); i++) r[i % 9] += Math.sign(f);
  for (let i = 0; i < Math.abs(b); i++) r[9 + (i % 9)] += Math.sign(b);
  return r;
};

type More = Record<string, unknown>;

export function roundsFixture(fake: ReturnType<typeof standInDb>) {
  const clear = () => {
    for (const k of Object.keys(fake.db)) fake.db[k] = [];
  };
  /** The event. Completed on 20 Dec 2026, after every rule line, unless told a day. */
  const base = (more: More = {}) => {
    clear();
    fake.add("Organization", { id: "o", name: "zz club" });
    for (const [id, name, pars] of [["c1", "zz one", ONE], ["c2", "zz two", TWO]] as const)
      fake.add("Course", { id, organizationId: "o", name, pars: JSON.stringify(pars), yards: JSON.stringify(new Array(18).fill(350)), strokeIndex: JSON.stringify(SI) });
    fake.add("Tee", { id: "t1", courseId: "c1", name: "White", courseRating: 70.2, slopeRating: 125, par: 71 });
    fake.add("Tee", { id: "t2", courseId: "c2", name: "White", courseRating: 72.8, slopeRating: 132, par: 72 });
    fake.add("Event", {
      id: "e", organizationId: "o", name: "zz event", dates: "6 June 2026", startOn: "2026-06-06", endOn: "2026-06-08",
      format: "stroke", course: "zz one", city: "", address: "", regDeadline: "", shareToken: "zz", status: "live", courseId: "c1",
      defaultTeeId: "t1", createdAt: new Date("2026-12-01"), completedAt: more.status === "completed" ? new Date("2026-12-20T20:00:00Z") : null, ...more,
    });
    for (const courseId of ["c1", "c2"]) fake.add("EventCourse", { eventId: "e", courseId });
  };
  const stage = (id: string, position: number, more: More = {}) =>
    fake.add("Stage", { id, eventId: "e", position, type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net", handicapAllowance: 95, courseId: "c1", teeId: "t1", ...more });
  const player = (id: string, handicap: number, seed: number, more: More = {}) =>
    fake.add("Player", { id, eventId: "e", name: `zz ${id}`, handicap, seed, email: `${id}@example.invalid`, memberId: `m-${id}`, ...more });
  const field = (handicap: number, ...ids: string[]) => ids.forEach((id, i) => player(id, handicap, i + 1));
  const card = (s: string, p: string, strokes: Card) =>
    fake.add("Scorecard", { id: `${s}-${p}`, eventId: "e", stageId: s, playerId: p, strokes: JSON.stringify(strokes), status: "approved" });
  /** A side and its card: one ball for a scramble or a foursomes, each partner's the same otherwise, so the better ball is the card. */
  const side = (s: string, name: string, members: string[], k: Card | null, oneBall = false) => {
    const id = `${s}-${name}`;
    fake.add("Team", { id, eventId: "e", stageId: s, name: `Pair ${name}`, seed: 1 });
    members.forEach((playerId, position) => fake.add("TeamMember", { teamId: id, playerId, position }));
    if (k) for (const playerId of oneBall ? [""] : members) fake.add("TeamScorecard", { eventId: "e", stageId: s, teamId: id, playerId, strokes: JSON.stringify(k) });
  };
  return { clear, base, stage, player, field, card, side };
}
