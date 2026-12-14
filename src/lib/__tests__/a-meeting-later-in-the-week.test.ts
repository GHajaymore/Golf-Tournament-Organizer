import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A MEETING PLAYED LATER IN THE SAME WEEK (ruling 8, 14 Dec 2026), pressed through the real actions and read off the real
 * tables. A league fixture is one match between two clubs, and its team sheet closes when THAT fixture tees off: from then a
 * pair that would win there with nobody to play is refused, and any other waits for an opponent (ruling 12).
 *
 * One nine-hole week of five clubs, a point a match: the rotation gives two meetings and a club that rests. The first is
 * played on Thursday, three pairs a club, every match level: a point and a half each. The second is played on Friday.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const session = { userId: "u", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (orig) => ({ ...(await orig<object>()), sessionOnScreen: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setUpLeague, CLUBS, holesOf, BLANK } = await import("./league-season-fixture");
const { leagueTable, leagueMeetings, leaguePairsWaiting } = await import("@/lib/services/league");
const { leagueWeekNow } = await import("@/lib/services/league-week");
const { drawLeagueWeek, markAbsentPair, nominatePair, withdrawPair } = await import("@/app/actions/league");
const { teamMatchBoard } = await import("@/lib/services/teams");
const { leagueWeekMeetings } = await import("@/lib/domain/league-draw");
const { LeagueMeetings } = await import("@/components/LeagueMeetings");
const { GUIDE_STEPS } = await import("@/lib/guide-steps");

type Row = Record<string, unknown>;
const [[T1, T2], [F1, F2]] = leagueWeekMeetings(CLUBS, 0).meetings;
const REFUSED = (club: string) => ({
  ok: false,
  error: `This meeting already has a score and nobody is waiting for an opponent, so zz ${club} cannot add a pair to it.`,
});

const clubOfTeam = (id: unknown) => fake.db.Team.find((t: Row) => t.id === id)!.clubGroupId as string;
const matchesOf = (club: string) => fake.db.Match.filter((m: Row) => [clubOfTeam(m.teamAId), clubOfTeam(m.teamBId)].includes(club));
const named = (id: unknown) => fake.db.Team.find((t: Row) => t.id === id)!.name as string;
const scoreAll = (club: string) => {
  for (const m of matchesOf(club)) m.holes = holesOf("E");
};
const points = async (club: string) => (await leagueTable("e", "match", 2)).rows.find((r) => r.clubId === club)!.points;
const onBoard = async (teamId: string) => (await teamMatchBoard("e", "s0", "Four-Ball", 100, 9)).find((r) => r.teamId === teamId)!;
/** A club's kth pair, named on the night: players 0 and 1, then 2 and 3, then 4 and 5. */
const name = (club: string, k: number) => nominatePair("s0", club, [`${club}${k * 2}`, `${club}${k * 2 + 1}`]);
const called = (club: string, k: number) => `zz ${club}${k * 2} / zz ${club}${k * 2 + 1}`;

/** The week's pairs put up by Thursday; Friday's clubs have `friday` each. Nothing drawn. */
function week(friday: [number, number], pairsAClub = 3) {
  setUpLeague(fake, [[`${T1}${T2} ...`, `${F1}${F2} ...`]], { leaguePairs: pairsAClub }, false);
  const gone = new Set([F1, F2].flatMap((c, i) => [0, 1, 2].filter((k) => k >= friday[i]).map((k) => `s0${c}${k}`)));
  fake.db.Team = fake.db.Team.filter((t: Row) => !gone.has(t.id as string));
  fake.db.TeamMember = fake.db.TeamMember.filter((t: Row) => !gone.has(t.teamId as string));
}
/** Thursday is drawn and played; nobody has named a pair for Friday. */
async function thursdayPlayed(pairsAClub = 3) {
  week([0, 0], pairsAClub);
  expect(await drawLeagueWeek("s0")).toMatchObject({ ok: true, matches: 3 });
  scoreAll(T1);
}
const thursdaysRows = () => JSON.stringify(matchesOf(T1));

describe("Thursday's meeting is scored, and Friday's clubs name their pairs", () => {
  const orders = [[F1, F1, F2, F2], [F1, F2, F1, F2], [F1, F2, F2, F1], [F2, F1, F1, F2], [F2, F1, F2, F1], [F2, F2, F1, F1]];
  // Every order two clubs can name two pairs in, and every answer a league may have given for how many it asks for.
  for (const pairsAClub of [0, 2, 3]) {
    it.each(orders.map((o) => [o.join(" "), o] as const))(`${pairsAClub} pairs a club: %s, and both matches are drawn`, async (_, order) => {
      await thursdayPlayed(pairsAClub);
      const before = thursdaysRows();
      const up: Record<string, number> = { [F1]: 0, [F2]: 0 };
      for (const club of order) expect(await name(club, up[club]++), `${club}'s pair ${up[club]}`).toEqual({ ok: true });

      // First pair against first pair, as the clubs listed them, the rotation's first club on side A.
      const friday = matchesOf(F1);
      expect(friday.map((m: Row) => `${named(m.teamAId)} v ${named(m.teamBId)}`).sort()).toEqual([0, 1].map((k) => `${called(F1, k)} v ${called(F2, k)}`).sort());
      expect(friday.every((m: Row) => m.holes === BLANK)).toBe(true);
      expect(new Set(friday.map((m: Row) => m.round)).size, "one meeting, one number").toBe(1);
      expect(friday[0].round).not.toBe(matchesOf(T1)[0].round);
      expect(thursdaysRows(), "Thursday's matches are as they were played").toBe(before);
      expect([await points(T1), await points(F1), await points(F2)]).toEqual([1.5, 0, 0]);

      // One hole on Friday, and nobody is waiting.
      friday[0].holes = JSON.stringify(["A", ...Array(8).fill(null)]);
      const [teams, members] = [fake.db.Team.length, fake.db.TeamMember.length];
      if (pairsAClub === 3) {
        // Three asked for and the other club two: a third pair would win with nobody to play, so it is refused, whole.
        expect(await name(F1, 2)).toEqual(REFUSED(F1));
        expect([fake.db.Team.length, fake.db.TeamMember.length]).toEqual([teams, members]);
        expect(await points(F1)).toBe(0);
        return;
      }
      // No number, or two and both clubs have them: it can win nothing, so it waits, and the sheet says so (ruling 12).
      expect(await name(F1, 2)).toEqual({ ok: true });
      const third = fake.db.Team.find((t: Row) => t.name === called(F1, 2))!.id as string;
      expect(matchesOf(F1)).toHaveLength(2);
      expect(await leaguePairsWaiting("e", "s0")).toEqual([third]);
      expect(await points(F1)).toBe(0);
      // The other club's next pair plays it, and nobody is waiting.
      expect(await name(F2, 2)).toEqual({ ok: true });
      expect(matchesOf(F1).map((m: Row) => `${named(m.teamAId)} v ${named(m.teamBId)}`)).toContain(`${called(F1, 2)} v ${called(F2, 2)}`);
      expect(matchesOf(F1)).toHaveLength(3);
      expect(await leaguePairsWaiting("e", "s0")).toEqual([]);
      expect([await points(T1), await points(F1), await points(F2)]).toEqual([1.5, 0, 0]);
    });
  }

  it("CONTROL: before Friday's first score the third pair is taken and waits; the other club's third pair takes it on", async () => {
    await thursdayPlayed();
    for (const k of [0, 1]) for (const c of [F1, F2]) await name(c, k);
    expect(await name(F1, 2)).toEqual({ ok: true });
    expect(matchesOf(F1)).toHaveLength(2);
    expect(await points(F1), "Thursday's score pays nobody on Friday").toBe(0);
    expect(await name(F2, 2)).toEqual({ ok: true });
    expect(matchesOf(F1).map((m: Row) => named(m.teamBId))).toContain(called(F2, 2));
  });
  it("CONTROL: in Thursday's own meeting nobody is waiting, so a pair is refused there", async () => {
    await thursdayPlayed();
    // Both clubs have two spare players once their third pairs are out of it.
    for (const c of [T1, T2]) {
      fake.db.Match = fake.db.Match.filter((m: Row) => ![m.teamAId, m.teamBId].includes(`s0${c}2`));
      fake.db.Team = fake.db.Team.filter((t: Row) => t.id !== `s0${c}2`);
      fake.db.TeamMember = fake.db.TeamMember.filter((t: Row) => t.teamId !== `s0${c}2`);
    }
    expect(await name(T1, 2)).toEqual(REFUSED(T1));
  });
  it("a Friday pair is changed after Thursday's score: taken out, and the one named in its place plays its match", async () => {
    await thursdayPlayed();
    for (const k of [0, 1]) for (const c of [F1, F2]) await name(c, k);
    const second = fake.db.Team.find((t: Row) => t.name === called(F1, 1))!;
    expect(await withdrawPair(second.id as string)).toEqual({ ok: true });
    expect(await name(F1, 2)).toEqual({ ok: true });
    expect(matchesOf(F1).map((m: Row) => `${named(m.teamAId)} v ${named(m.teamBId)}`).sort()).toEqual([`${called(F1, 0)} v ${called(F2, 0)}`, `${called(F1, 2)} v ${called(F2, 1)}`]);
  });
});

describe("a pair nobody was put up against on Friday", () => {
  const third = `s0${F1}2`;
  /** Friday is three pairs against two, drawn with Thursday before anybody plays. */
  const drawn = async () => {
    week([3, 2]);
    expect(await drawLeagueWeek("s0")).toMatchObject({ ok: true, matches: 5, unmatched: 1, short: { wins: 1 } });
  };
  const sheet = async () => {
    const meeting = (await leagueMeetings("e", "s0", "match", 2)).find((m) => m.clubAId === F1 || m.clubBId === F1)!;
    const html = renderToStaticMarkup(createElement(LeagueMeetings, { meetings: [meeting], system: "match", desk: null }));
    // The row of the pair with nobody to play: a dash for its points until they count.
    const row = html.split("<tr").find((r) => r.includes("Unopposed"))!.split("</tr>")[0];
    return { counts: meeting.unopposedCounts, total: meeting.pointsA + meeting.pointsB, dash: row.includes("—"), one: row.includes("1.00") };
  };

  it("is paid by Friday's first score and not by Thursday's, in the clubs' table, the pairs' table and on the meeting", async () => {
    await drawn();
    scoreAll(T1);
    expect([await points(T1), await points(F1)]).toEqual([1.5, 0]);
    expect((await onBoard(third)).played).toBe(0);
    expect(await sheet()).toEqual({ counts: false, total: 0, dash: true, one: false });

    matchesOf(F1)[0].holes = JSON.stringify(["B", ...Array(8).fill(null)]);
    expect([await points(T1), await points(F1), await points(F2)], "the win, and no four-ball of Friday's is finished").toEqual([1.5, 1, 0]);
    expect(await onBoard(third)).toMatchObject({ played: 1, wins: 1, points: 1 });
    expect(await sheet()).toEqual({ counts: true, total: 1, dash: false, one: true });
  });
  it("may still be taken out after Thursday's score, and not after Friday's", async () => {
    await drawn();
    scoreAll(T1);
    expect(await withdrawPair(third)).toEqual({ ok: true });
    expect(fake.db.Team.some((t: Row) => t.id === third)).toBe(false);

    await drawn();
    scoreAll(F1);
    expect(await withdrawPair(third)).toEqual({ ok: false, error: `zz ${F1} pair 3 won unopposed this week, and its points are in the table.` });
  });
  it("is played after all, where the other club names its third pair on Friday", async () => {
    await drawn();
    scoreAll(T1);
    expect(await name(F2, 2)).toEqual({ ok: true });
    expect(matchesOf(F1)).toHaveLength(3);
    scoreAll(F1);
    expect([await points(F1), await points(F2)]).toEqual([1.5, 1.5]);
  });
});

describe("the pairs the team sheets say are waiting for an opponent", () => {
  const third = `s0${F1}2`;
  const waiting = () => leaguePairsWaiting("e", "s0");
  /** Friday is three pairs against two, drawn before anybody plays, in a league that asks for `pairsAClub`. */
  const threeAgainstTwo = async (pairsAClub: number) => {
    week([3, 2], pairsAClub);
    expect(await waiting(), "nothing is drawn, so nobody is waited for").toEqual([]);
    await drawLeagueWeek("s0");
  };

  it.each([0, 2])("%i pairs a club: the third pair waits, before its meeting's first score and after it", async (pairsAClub) => {
    await threeAgainstTwo(pairsAClub);
    expect(await waiting()).toEqual([third]);
    scoreAll(F1);
    expect(await waiting()).toEqual([third]);
    expect(await points(F1), "two matches level, and nothing for the third pair").toBe(1);
    // Finished, the week takes no pair, so nobody is waited for.
    fake.db.Stage[0].closedAt = new Date("2026-12-12T21:00:00Z");
    expect(await waiting()).toEqual([]);
  });
  it("CONTROL: three a club, and it wins unopposed, so it waits for nobody", async () => {
    await threeAgainstTwo(3);
    expect(await waiting()).toEqual([]);
    scoreAll(F1);
    expect([await waiting(), await points(F1)]).toEqual([[], 2]);
  });
  it("the club that rests waits for nobody, and a Friday club in no match yet waits for the club it meets", async () => {
    await thursdayPlayed(2);
    const rests = leagueWeekMeetings(CLUBS, 0).bye!;
    expect(await name(rests, 0)).toEqual({ ok: true });
    expect(await waiting()).toEqual([]);
    expect(await name(F1, 0)).toEqual({ ok: true });
    expect(await waiting()).toEqual([fake.db.Team.find((t: Row) => t.name === called(F1, 0))!.id]);
  });
  it("one idle in each club and no score: the week is drawn again, so neither is said to wait", async () => {
    week([0, 0], 2);
    await drawLeagueWeek("s0");
    for (const c of [F1, F2]) expect(await name(c, 0)).toEqual({ ok: true });
    expect(matchesOf(F1)).toHaveLength(0);
    expect(await waiting()).toEqual([]);
  });
});

describe("drawing the week again, once one of its meetings has a score", () => {
  it("leaves that meeting alone and draws the other again: it asks first, and counts only what it would discard", async () => {
    week([3, 3]);
    await drawLeagueWeek("s0");
    scoreAll(T1);
    const before = thursdaysRows();
    expect(await withdrawPair(`s0${F1}0`)).toEqual({ ok: true });

    expect(await drawLeagueWeek("s0")).toEqual({ ok: false, error: "This week is already drawn.", needsConfirm: true, existing: 2, kept: 3 });
    expect(await drawLeagueWeek("s0", true)).toMatchObject({
      ok: true, matches: 2, kept: 3, unmatched: 1, short: { said: [`zz ${F1} have no third pair, so zz ${F2} win that match.`], wins: 1 },
    });
    expect(matchesOf(F1).map((m: Row) => [m.teamAId, m.teamBId])).toEqual([[`s0${F1}1`, `s0${F2}0`], [`s0${F1}2`, `s0${F2}1`]]);
    expect(new Set(matchesOf(F1).map((m: Row) => m.round))).toEqual(new Set([2]));
    expect(thursdaysRows()).toBe(before);
  });
  it("keeps a meeting recorded as one neither pair came to, and that closes no sheet; CONTROL: put back, it is drawn again", async () => {
    week([3, 3]);
    await drawLeagueWeek("s0");
    scoreAll(T1);
    const match = matchesOf(F1)[0].id as string;
    expect(await markAbsentPair(match, "both")).toEqual({ ok: true });
    const now = await leagueWeekNow("e", "s0");
    expect([[...now.underWay].sort(), [...now.recorded].sort()]).toEqual([[T1, T2].sort(), [F1, F2].sort()]);
    const all = JSON.stringify(fake.db.Match);
    expect(await drawLeagueWeek("s0", true)).toEqual({ ok: false, error: expect.stringMatching(/ has scores/) });
    expect(JSON.stringify(fake.db.Match)).toBe(all);

    expect(await markAbsentPair(match, "")).toEqual({ ok: true });
    expect(await drawLeagueWeek("s0", true)).toMatchObject({ ok: true, matches: 3, kept: 3 });
  });
  it("draws a meeting nobody was in, without a question: there is nothing to discard", async () => {
    // Named after the draw and before anybody had scored, so neither was given a match; then Thursday is played.
    week([0, 0]);
    await drawLeagueWeek("s0");
    for (const c of [F1, F2]) expect(await name(c, 0)).toEqual({ ok: true });
    expect(matchesOf(F1)).toHaveLength(0);
    scoreAll(T1);
    expect(await drawLeagueWeek("s0")).toMatchObject({ ok: true, matches: 1, kept: 3, unmatched: 0 });
    expect(matchesOf(F1).map((m: Row) => `${named(m.teamAId)} v ${named(m.teamBId)}`)).toEqual([`${called(F1, 0)} v ${called(F2, 0)}`]);
  });
  it("says what is missing when Friday's clubs have nobody up, and refuses once every meeting has a score", async () => {
    await thursdayPlayed();
    expect(await drawLeagueWeek("s0", true)).toEqual({ ok: false, error: "The meetings without a score need a pair from both clubs. Nominate pairs first." });

    week([3, 3]);
    await drawLeagueWeek("s0");
    scoreAll(T1);
    scoreAll(F1);
    const all = JSON.stringify(fake.db.Match);
    for (const yes of [false, true]) {
      expect(await drawLeagueWeek("s0", yes)).toEqual({ ok: false, error: expect.stringMatching(/ has scores — clear them on Score entry first\.$/) });
    }
    expect(JSON.stringify(fake.db.Match)).toBe(all);
  });
  it.each([
    ["Thursday's", T1, F1],
    ["Friday's", F1, T1],
  ])("a first score of %s that lands while the press waits its turn keeps that meeting, and only it", async (_, scored, other) => {
    week([3, 3]);
    await drawLeagueWeek("s0");
    const ids = (club: string) => matchesOf(club).map((m: Row) => m.id);
    const [kept, drawnAgain] = [ids(scored), ids(other)];
    fake.hooks.onLock = () => {
      fake.hooks.onLock = null;
      scoreAll(scored);
    };
    try {
      expect(await drawLeagueWeek("s0", true)).toMatchObject({ ok: true, matches: 3, kept: 3 });
    } finally {
      fake.hooks.onLock = null;
    }
    expect(ids(scored)).toEqual(kept);
    expect(ids(other)).toHaveLength(3);
    expect(ids(other).some((id: unknown) => drawnAgain.includes(id))).toBe(false);
  });
  it("which clubs meet is fixed by the week's first score: a club that joins since moves the rotation, not Friday", async () => {
    week([3, 3]);
    await drawLeagueWeek("s0");
    scoreAll(T1);
    fake.add("Group", { id: "Z", eventId: "e", name: "zz Z", position: -1 });
    for (const p of [0, 1]) fake.add("Player", { id: `Z${p}`, eventId: "e", name: `zz Z${p}`, email: `Z${p}@example.invalid`, handicap: 0, seed: 1, status: "confirmed", groupId: "Z" });
    expect(leagueWeekMeetings(["Z", ...CLUBS], 0).meetings.map((m) => [...m].sort().join("")), "CONTROL: the rotation has moved").not.toContain([F1, F2].sort().join(""));
    // The rotation gives it a club that is meeting another, which has a pair with nobody to play: it is not handed that pair,
    // as it is named or as the week is drawn again.
    const its = leagueWeekMeetings(["Z", ...CLUBS], 0).meetings.find((m) => m.includes("Z"))!.find((c) => c !== "Z")!;
    expect([T1, T2]).toContain(its);
    fake.db.Match = fake.db.Match.filter((m: Row) => ![m.teamAId, m.teamBId].includes(`s0${its}2`));
    expect(await name("Z", 0)).toEqual({ ok: true });
    expect(matchesOf("Z")).toHaveLength(0);
    expect(await drawLeagueWeek("s0", true)).toMatchObject({ ok: true, matches: 3, kept: 2 });
    expect(matchesOf("Z")).toHaveLength(0);
    expect(new Set(matchesOf(F1).flatMap((m: Row) => [clubOfTeam(m.teamAId), clubOfTeam(m.teamBId)]))).toEqual(new Set([F1, F2]));
  });
});

describe("a score, in whichever table it is kept, closes its own meeting and no other", () => {
  beforeEach(async () => {
    week([3, 3]);
    await drawLeagueWeek("s0");
  });
  const card = JSON.stringify([4, ...Array(8).fill(null)]);
  const underWay = async () => [...(await leagueWeekNow("e", "s0")).underWay].sort();
  const first = () => matchesOf(F1)[0];

  it.each<[string, () => void]>([
    ["a hole won", () => Object.assign(first(), { holes: JSON.stringify([null, "B", ...Array(7).fill(null)]) })],
    ["a match conceded, with no hole on it", () => Object.assign(first(), { forfeitedBy: `s0${F2}0` })],
    ["a stroke on a pair's card", () => fake.add("TeamScorecard", { eventId: "e", stageId: "s0", teamId: `s0${F2}1`, playerId: `${F2}2`, strokes: card })],
    ["a stroke on the match's card", () => fake.add("MatchScorecard", { eventId: "e", matchId: first().id, slot: "A", strokes: card })],
    ["a stroke on a player's own card", () => fake.add("Scorecard", { eventId: "e", stageId: "s0", playerId: `${F1}3`, strokes: card })],
  ])("%s", async (_, write) => {
    expect(await underWay()).toEqual([]);
    write();
    expect(await underWay()).toEqual([F1, F2].sort());
  });
  it("CONTROL: a card with nothing on it is no score", async () => {
    fake.add("TeamScorecard", { eventId: "e", stageId: "s0", teamId: `s0${F1}0`, playerId: `${F1}0`, strokes: BLANK });
    expect(await underWay()).toEqual([]);
  });
});

describe("one function says whether a meeting has a score", () => {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const path = join(dir, f);
      if (statSync(path).isDirectory()) return f === "__tests__" ? [] : files(path);
      return /\.tsx?$/.test(f) ? [path.split("\\").join("/")] : [];
    });
  it("is worked in the domain, read off the rows in one service, and asked by the table, the late pair and the draw", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const tree = files("src").map((path) => ({ path, text: readSource(path) }));
    const holding = (what: RegExp) => tree.filter((f) => what.test(f.text)).map((f) => f.path).sort();
    expect(holding(/\bclubsUnderWay\(/)).toEqual(["src/lib/domain/league-draw.ts", "src/lib/services/league-week.ts"]);
    expect(holding(/\bleagueWeekNow\(/)).toEqual(["src/lib/services/league-seat.ts", "src/lib/services/league-unopposed.ts", "src/lib/services/league-week.ts"]);
    // The three that used to ask the week: nobody asks it of the round's result rows beside the one reader.
    for (const path of ["src/lib/services/league-seat.ts", "src/lib/services/league-unopposed.ts"]) {
      expect(readSource(path), path).not.toMatch(/matchResultStored|hasAStroke|enteredCardCount/);
    }
  });
  it("the guide says it in the ruling's words, and no longer says the week", () => {
    const guide = JSON.stringify(GUIDE_STEPS);
    expect(guide).toContain("Once a meeting has a score, a pair that would win with nobody to play is refused. Any other pair waits for an opponent. Once the round is marked finished");
    expect(guide).not.toContain("name a pair only where one is waiting");
    expect(guide).toContain("its points go in with that meeting's first score");
    expect(guide).not.toContain("Once the week has a score");
    expect(guide).not.toContain("is refused once the week has any result");
  });
});
