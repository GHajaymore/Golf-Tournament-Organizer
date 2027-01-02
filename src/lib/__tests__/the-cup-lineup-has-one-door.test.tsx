import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSource } from "./source";

/**
 * A TEAM CUP'S LINEUP IS MADE AND CHANGED IN ONE PLACE, AND NO PRESS ANYWHERE LOSES A PLAYED POINT (H10, 14 Dec 2026).
 *
 * The real actions pressed on a cup in memory: two teams of six and twelve matches, so 6½ wins. Two presses at once, and the
 * locks themselves, are `every-door-that-changes-a-lineup.audit.test.ts`, on real rows.
 */
const fake = await vi.hoisted(async () => (await import("./a-cup-in-memory")).cupDb());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/cup", useSearchParams: () => new URLSearchParams() }));
const session = { userId: "u", name: "Secretary", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o" };
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getSession: async () => session }));
vi.mock("@/lib/services/shown-event", async (orig) => ({ ...(await orig<object>()), sessionOnScreen: async () => session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setUpCup, LINEUP, FIVE_AND_FOUR } = await import("./a-cup-in-memory");
const cup = await import("@/app/actions/cup");
const tournament = await import("@/app/actions/tournament");
const teams = await import("@/app/actions/teams");
const { disqualifyPlayer } = await import("@/app/actions/disqualify");
const { cupBoard } = await import("@/lib/services/cup");
const { cupLineupPropsFor, playersInLineup } = await import("@/lib/services/cup-teams");
const { leftInLineupWords } = await import("@/lib/domain/cup-lineup");
const { leftByApply } = await import("@/lib/domain/round-change");
const { CupLineup } = await import("@/components/CupLineup");
const { TeamsClient } = await import("@/components/TeamsClient");

type Row = Record<string, unknown>;
const OK = { ok: true };
const no = (error: string) => ({ ok: false, error });
const PAIRS_DOOR = "These pairs are the cup lineup. Change them on Team cup.";
const HAS_SCORES = "That match has scores in it, so it stays. Clear its scores first.";
const UNDER_WAY = "That session is under way, so its lineup stays announced.";

const event = () => fake.db.Event[0];
const matchesOf = (s: string) => (fake.db.Match ?? []).filter((m: Row) => m.stageId === s);
const stage = (id: string) => fake.db.Stage.find((s: Row) => s.id === id)!;
const player = (id: string) => fake.db.Player.find((p: Row) => p.id === id)!;
const board = async (staff = false) => {
  const r = await cupBoard("e", { staff });
  if (!r.ok) throw new Error(r.reason);
  return r.board;
};
const pick = async (s: string, announce = true) => {
  for (const [a, b] of LINEUP[s]) expect(await cup.addCupMatch(s, a, b)).toEqual(OK);
  if (announce) expect(await cup.publishCupLineup(s)).toEqual(OK);
};
const win = async (s: string, i: number) =>
  expect(await tournament.saveMatchHoles(matchesOf(s)[i].id as string, FIVE_AND_FOUR as never)).toMatchObject(OK);
/** The committee's correction, open on one scope of a live tournament. */
const correcting = (scope: string) =>
  Object.assign(event(), { status: "live", correctionScope: scope, correctionUntil: new Date(Date.now() + 3.6e6), correctionBy: "Secretary", correctionReason: "zz" });
/** What somebody else did while this press waited for the event's lock. */
const meanwhile = (what: () => void) => {
  fake.hooks.onLock = () => {
    fake.hooks.onLock = null;
    what();
  };
};
const lineupOnScreen = async () => {
  const { lineup } = await cupLineupPropsFor("e", await board(true));
  return renderToStaticMarkup(createElement(CupLineup, { ...lineup, locked: false, lockWhy: null, dayLock: null, settingsHere: false }));
};

beforeEach(() => {
  setUpCup(fake);
  fake.hooks.onLock = null;
});

describe("the pairs are made and changed on Team cup only", () => {
  it("before launch: each of the five presses on Teams is refused, and the twelve matches stand, 6½ to win", async () => {
    for (const s of ["s1", "s2", "s3"]) await pick(s);
    const pair = matchesOf("s2")[0].teamAId as string;
    expect(await teams.deleteTeam(pair)).toEqual(no(PAIRS_DOOR));
    expect(await teams.removeTeamMember(pair, "A1", true)).toEqual(no(PAIRS_DOOR));
    expect(await teams.addTeamMember(pair, "A2")).toEqual(no(PAIRS_DOOR));
    expect(await teams.renameTeam(pair, "zz another name")).toEqual(no(PAIRS_DOOR));
    expect(await teams.createTeam("Third pair", "s2")).toEqual(no(PAIRS_DOOR));
    const now = await board();
    expect([now.sessions.map((s) => s.matches.length), now.target]).toEqual([[3, 3, 6], 6.5]);
    expect(fake.db.TeamMember).toHaveLength(24);
  });

  it("live, after a four-ball is won and with a correction open on the sides: refused, and Aces keep their point", async () => {
    await pick("s2");
    event().status = "live";
    await win("s2", 0);
    correcting("sides");
    expect(await teams.deleteTeam(matchesOf("s2")[0].teamAId as string)).toEqual(no(PAIRS_DOOR));
    expect((await board()).tally.a).toBe(1);
  });

  it("CONTROL: a side of any other team round is still made and removed there", async () => {
    fake.add("Stage", { id: "bb", eventId: "e", position: 3, type: "Stroke Play Round", format: "Best Ball", description: "Best ball", holes: 18 });
    expect(await teams.createTeam("Oaks", "bb")).toEqual(OK);
    const side = fake.db.Team.find((t: Row) => t.stageId === "bb")!;
    expect(await teams.renameTeam(side.id as string, "Elms")).toEqual(OK);
    expect(await teams.deleteTeam(side.id as string)).toEqual(OK);
    expect(fake.db.Team).toHaveLength(0);
  });

  it("the cards on Teams are read only, with the sentence and the way there over them", () => {
    const draw = (cupSession: boolean) =>
      renderToStaticMarkup(
        createElement(TeamsClient, {
          rounds: [{ id: "s2", label: "Four-balls", format: "Four-Ball" }],
          activeRoundId: "s2",
          format: {
            name: "Four-Ball", desc: "", min: 2, max: 2, sharesOneCard: false, allowance: 90, recommendedAllowance: 90, allowanceOverridden: false, shares: null,
            recommendedShares: null, sharesOverridden: false, countBest: null, countBestOverridden: false, bestBall: null, maxCountBest: 2, allowanceIsConvention: false,
          },
          teams: [{ id: "t1", name: "A1 & A3", members: [{ playerId: "A1", name: "A1", handicap: 0 }], playingHandicap: 0 }],
          problems: [], unassigned: [], matchCount: 3, drawsMatches: false, drawnAsNextRound: false, matchesHere: false, teeTimesHref: "/foursomes", cup: cupSession,
        } as never),
      );
    const shut = draw(true);
    expect(shut).toContain(PAIRS_DOOR);
    expect(shut).toContain('href="/cup"');
    for (const control of ["Remove team", "Remove A1", "Add player", "Add team", "Draw sides automatically", "Name of A1"]) {
      expect(shut, control).not.toContain(control);
      expect(draw(false), `CONTROL: ${control}`).toContain(control);
    }
    expect(readSource("src/app/(app)/teams/page.tsx")).toMatch(/cup=\{isCupSession\(active\)\}/);
  });
});

describe("a player in a lineup stays on his team, at both doors that move one", () => {
  const IN_SINGLES = "A1 is in the singles lineup. Remove that match on Team cup first, then move them.";

  it("before launch: refused on Team cup and on Flights, with no question to say yes to, and six matches stay", async () => {
    await pick("s3");
    expect(await cup.setCupPlayerTeam("A1", "B")).toEqual(no(IN_SINGLES));
    expect(await cup.setCupPlayerTeam("A1", "")).toEqual(no(IN_SINGLES));
    for (const anyway of [false, true]) expect(await tournament.movePlayerToGroup("A1", "B", anyway)).toEqual(no(IN_SINGLES));
    expect(player("A1").groupId).toBe("A");
    expect((await board()).sessions[2].matches).toHaveLength(6);
  });

  it("in two lineups, both are named", async () => {
    await pick("s1");
    await pick("s3");
    expect(await cup.setCupPlayerTeam("A1", "B")).toEqual(no("A1 is in the foursomes and singles lineups. Remove those matches on Team cup first, then move them."));
  });

  it("once he has played he cannot change teams, whatever correction is open", async () => {
    await pick("s3");
    event().status = "live";
    await win("s3", 0);
    correcting("flights");
    const played = no("A1 has played for Aces in this cup, so can't change teams.");
    for (const anyway of [false, true]) expect(await tournament.movePlayerToGroup("A1", "B", anyway)).toEqual(played);
    correcting("cup");
    expect(await cup.setCupPlayerTeam("A1", "B")).toEqual(played);
    expect((await board()).tally.a).toBe(1);
  });

  it("put in a match while the press waited: asked again under the lock, at both doors", async () => {
    const lineUpA1 = () => void fake.add("Match", { eventId: "e", stageId: "s3", groupId: "A", round: 1, playerAId: "A1", playerBId: "B1" });
    meanwhile(lineUpA1);
    expect(await cup.setCupPlayerTeam("A1", "B")).toEqual(no(IN_SINGLES));
    fake.db.Match = [];
    meanwhile(lineUpA1);
    expect(await tournament.movePlayerToGroup("A1", "B")).toEqual(no(IN_SINGLES));
    expect(player("A1").groupId).toBe("A");
  });

  it("CONTROL: with his match taken out he moves, by either door", async () => {
    await pick("s3", false);
    expect(await cup.removeCupMatch(matchesOf("s3")[0].id as string)).toEqual(OK);
    expect(await cup.setCupPlayerTeam("A1", "B")).toEqual(OK);
    expect(await tournament.movePlayerToGroup("A1", "A")).toEqual(OK);
    expect(player("A1").groupId).toBe("A");
  });

  it("the flights are not made again under a lineup, by Make the flights again or a new field limit", async () => {
    await pick("s3");
    const was = fake.db.Player.map((p: Row) => [p.id, p.groupId, p.status]);
    expect(await tournament.regenGroups("balanced", "count", 2, true, 99)).toEqual(
      no("This cup's lineup is picked from these teams. Remove its matches on Team cup first, then make the flights again."),
    );
    expect(await tournament.applyManualCount(10, true)).toEqual(
      no("This cup's lineup is picked from these teams. Remove its matches on Team cup first, then change the field limit."),
    );
    expect(fake.db.Player.map((p: Row) => [p.id, p.groupId, p.status])).toEqual(was);
  });
});

describe("a match the board cannot place, left by a move made before the rule", () => {
  const BOTH = "Both players are on one team. Remove this match.";

  it("is said to staff and can be taken out, and B1 is free again; nobody else is told of it", async () => {
    await pick("s3");
    player("A1").groupId = "B";
    const staff = await board(true);
    expect(staff.unplaced.map((m) => [m.a, m.b, m.why])).toEqual([[["A1"], ["B1"], BOTH]]);
    expect((await board()).unplaced).toEqual([]);
    const html = await lineupOnScreen();
    expect(html).toContain(BOTH);
    expect(html).toContain("Remove A1 v B1");
    expect(await cup.removeCupMatch(staff.unplaced[0].id)).toEqual(OK);
    player("A1").groupId = "A";
    expect(await cup.addCupMatch("s3", ["A1"], ["B1"])).toEqual(OK);
  });

  it("stops the announcement, by name", async () => {
    await pick("s3", false);
    player("A1").groupId = "B";
    expect(await cup.publishCupLineup("s3")).toEqual(no(`A1 v B1: ${BOTH}`));
    expect(stage("s3").lineupPublished).toBe(false);
  });

  it("once played it stays, and putting him back gives Aces their point again", async () => {
    await pick("s3");
    event().status = "live";
    await win("s3", 0);
    player("A1").groupId = "B";
    expect((await board()).tally.a).toBe(0);
    const html = await lineupOnScreen();
    expect(html).toContain("A1 played this match for Aces. Put them back on Aces and it counts again.");
    expect(html).not.toContain("Remove A1 v B1");
    // His card on Teams offers the move, and nobody else's in the match does.
    const held = playersInLineup(await board(true));
    expect([held.includes("A1"), held.includes("B1")]).toEqual([false, true]);
    correcting("cup");
    // Only he goes back, and only to his own team: B1 sent to Aces would hand the point to Blues.
    expect(await cup.setCupPlayerTeam("B1", "A")).toEqual(no("B1 has played for Blues in this cup, so can't change teams."));
    expect(await cup.setCupPlayerTeam("A1", "A")).toEqual(OK);
    expect((await board()).tally.a).toBe(1);
  });
});

describe("a match with one side gone, left by a pair deleted before the rule", () => {
  /** The first four-ball, its Aces pair deleted on Teams & pairs; both its players are still entered. */
  const halfGone = async () => {
    await pick("s2");
    event().status = "live";
    const m = matchesOf("s2")[0];
    fake.db.Team = fake.db.Team.filter((t: Row) => t.id !== m.teamAId);
    return m;
  };

  it("nothing in it: it says so, and Remove takes it out", async () => {
    const m = await halfGone();
    const html = await lineupOnScreen();
    expect(html).toContain("One side of this match is gone. Remove this match.");
    expect(html).toContain("Remove Nobody v B1");
    expect(await cup.removeCupMatch(m.id as string)).toEqual(OK);
  });

  it("begun: no button it cannot press, and the way out is to clear its scores first", async () => {
    const m = await halfGone();
    m.holes = JSON.stringify(["A", ...Array(17).fill(null)]);
    const html = await lineupOnScreen();
    expect(html).toContain("One side of this match is gone. Clear its scores on Score entry, then remove it here.");
    expect(html).not.toContain("Remove Nobody v B1");
    // Nor is the pair still there told it can be put back: with nobody against it, no move makes it count.
    fake.db.Team.find((t: Row) => t.id === m.teamBId)!.clubGroupId = "A";
    expect(await lineupOnScreen()).toContain("One side of this match is gone. Clear its scores on Score entry, then remove it here.");
    expect(await cup.removeCupMatch(m.id as string)).toEqual(no(HAS_SCORES));
    expect(await tournament.clearMatch(m.id as string, undefined, [["A", ...Array(17).fill(null)]])).toMatchObject(OK);
    expect(await cup.removeCupMatch(m.id as string)).toEqual(OK);
  });
});

describe("one stroke is a start", () => {
  const oneStroke = async () => {
    Object.assign(stage("s3"), { scoreInput: "gross-cards", matchKeptBy: "cards" });
    await pick("s3");
    event().status = "live";
    fake.add("MatchScorecard", { eventId: "e", matchId: matchesOf("s3")[0].id, slot: "B", strokes: JSON.stringify([5, ...Array(17).fill(null)]) });
  };

  it("on either singles card: the match stays, the lineup stays announced, and both buttons go", async () => {
    await oneStroke();
    expect(await cup.removeCupMatch(matchesOf("s3")[0].id as string)).toEqual(no(HAS_SCORES));
    expect(await cup.hideCupLineup("s3")).toEqual(no(UNDER_WAY));
    expect(fake.db.MatchScorecard).toHaveLength(1);
    const html = await lineupOnScreen();
    expect(html).not.toContain("Remove A1 v B1");
    expect(html).toContain("Remove A2 v B2");
    expect(html).not.toContain("Take the announcement back");
    fake.db.MatchScorecard = [];
    const before = await lineupOnScreen();
    expect(before, "CONTROL").toContain("Remove A1 v B1");
    expect(before, "CONTROL").toContain("Take the announcement back");
  });

  it("and so is a partner's stroke, or a pick-up, in a four-ball; a card saved blank is not", async () => {
    await pick("s2");
    const m = matchesOf("s2")[0];
    const card = fake.add("TeamScorecard", { eventId: "e", stageId: "s2", teamId: m.teamAId, matchId: m.id, playerId: "A1", strokes: JSON.stringify([5, ...Array(17).fill(null)]) });
    expect(await cup.removeCupMatch(m.id as string)).toEqual(no(HAS_SCORES));
    expect(await cup.hideCupLineup("s2")).toEqual(no(UNDER_WAY));
    Object.assign(card, { strokes: JSON.stringify(Array(18).fill(null)), pickedUp: JSON.stringify([true, ...Array(17).fill(false)]) });
    expect(await cup.removeCupMatch(m.id as string)).toEqual(no(HAS_SCORES));
    card.pickedUp = "[]";
    expect(await cup.removeCupMatch(m.id as string)).toEqual(OK);
  });

  it("a hole tapped while the press waited is seen: nothing is taken out", async () => {
    await pick("s3");
    const m = matchesOf("s3")[0];
    const tap = () => void (m.holes = JSON.stringify(["A", ...Array(17).fill(null)]));
    meanwhile(tap);
    expect(await cup.removeCupMatch(m.id as string)).toEqual(no(HAS_SCORES));
    m.holes = JSON.stringify(Array(18).fill(null));
    meanwhile(tap);
    expect(await cup.hideCupLineup("s3")).toEqual(no(UNDER_WAY));
    expect([matchesOf("s3").length, stage("s3").lineupPublished]).toEqual([6, true]);
  });
});

describe("somebody in a lineup leaves the event", () => {
  it("withdrawn: each match he leaves is named, with what the Committee may do; nothing is conceded", async () => {
    await pick("s2");
    await pick("s3");
    event().status = "live";
    const r = (await tournament.removeSignup("A1")) as { ok: true; said: string };
    expect(r.ok).toBe(true);
    expect(r.said).toContain("A1 is in the four-ball: A1 & A3 v B1 & B3 and the singles: A1 v B1. Replace them or concede them on Team cup. A3 may play alone (Rule 23.4).");
    expect(fake.db.Match.every((m: Row) => m.forfeitedBy === "")).toBe(true);
    expect(await lineupOnScreen()).toContain("A1 is out of the event. A3 may play alone (Rule 23.4).");
  });

  it("disqualified: the same words; a match begun may only be conceded", async () => {
    await pick("s3");
    event().status = "live";
    expect(await disqualifyPlayer("A1", "zz reason")).toEqual({ ok: true, said: "A1 is in the singles: A1 v B1. Replace them or concede it on Team cup." });
    matchesOf("s3")[1].holes = JSON.stringify(["A", ...Array(17).fill(null)]);
    expect(await disqualifyPlayer("A2", "zz reason")).toEqual({ ok: true, said: "A2 is in the singles: A2 v B2. Concede it on Team cup." });
  });

  /** Golf, 2 Jan 2027: a side concedes, never the desk for it. Told "Concede it on Team cup", a desk gave away a match won on the cards. */
  it.each([
    ["withdrawn", async () => ((await tournament.removeSignup("A1")) as { said: string }).said],
    ["disqualified", async () => ((await disqualifyPlayer("A1", "zz reason")) as { said: string }).said],
  ])("%s from a four-ball that has begun: the partner may play on, and it is conceded only if the partner stops too", async (_, leaves) => {
    await pick("s2");
    event().status = "live";
    matchesOf("s2")[0].holes = JSON.stringify(["A", ...Array(17).fill(null)]);
    const said = await leaves();
    expect(said).toContain("A1 is in the four-ball: A1 & A3 v B1 & B3. A3 may play on alone (Rule 23.4). Concede it on Team cup only if A3 stops too.");
    expect(said, "the desk is told to concede a match the partner may finish").not.toContain("Concede it on Team cup.");
    expect(fake.db.Match.every((m: Row) => m.forfeitedBy === "")).toBe(true);
  });

  it("with both partners gone the four-ball that has begun is the side's to concede; a match not begun beside one that has keeps its own words", () => {
    const four = { kind: "Four-Ball", match: "A1 & A3 v B1 & B3", begun: true };
    expect(leftInLineupWords("A1", [{ ...four, alone: null }])).toEqual(["A1 is in the four-ball: A1 & A3 v B1 & B3. Concede it on Team cup."]);
    expect(leftInLineupWords("A1", [{ ...four, alone: "A3" }, { kind: "Singles", match: "A1 v B1", begun: false, alone: null }])).toEqual([
      "A1 is in the singles: A1 v B1. Replace them or concede it on Team cup.",
      "A1 is in the four-ball: A1 & A3 v B1 & B3. A3 may play on alone (Rule 23.4). Concede it on Team cup only if A3 stops too.",
    ]);
  });

  it("CONTROL: a match already decided is not his to leave, and a player in no lineup leaves none", async () => {
    await pick("s3");
    event().status = "live";
    await win("s3", 0);
    expect(await disqualifyPlayer("A1", "zz reason")).toEqual(OK);
    fake.db.Match = [];
    expect(await disqualifyPlayer("A2", "zz reason")).toEqual(OK);
  });

  it("a singles or a foursomes is not announced without him; a four-ball goes out", async () => {
    for (const s of ["s1", "s2", "s3"]) await pick(s, false);
    player("A1").status = "withdrawn";
    const out = no("A1 is out of the event and is in this lineup. Remove that match and pick another player, then announce it.");
    expect(await cup.publishCupLineup("s1")).toEqual(out);
    expect(await cup.publishCupLineup("s3")).toEqual(out);
    expect(await cup.publishCupLineup("s2")).toEqual(OK);
    expect(fake.db.Stage.map((s: Row) => s.lineupPublished)).toEqual([false, true, false]);
    // With both partners gone there is nobody to play alone.
    expect(await cup.hideCupLineup("s2")).toEqual(OK);
    player("A3").status = "withdrawn";
    expect(await cup.publishCupLineup("s2")).toEqual(
      no("A1 and A3 are out of the event and are in this lineup. Remove that match and pick other players, then announce it."),
    );
  });
});

describe("a session's format and holes, with its lineup in it", () => {
  const ASK = {
    ok: false, needsConfirm: true, matches: 3,
    headline: "This makes the session singles.",
    says: "Its 3 matches are for pairs, so they are taken out and you pick again.",
    confirmLabel: "Change and clear the lineup",
    keepLabel: "Four-Ball",
  };

  it("four-ball to singles: asked, and on the yes the lineup is cleared; nothing moves before it", async () => {
    await pick("s2", false);
    expect(await tournament.setStageFormat("s2", "Match Play")).toEqual(ASK);
    expect([stage("s2").format, matchesOf("s2").length]).toEqual(["Four-Ball", 3]);
    expect(await tournament.setStageFormat("s2", "Match Play", true, 3)).toMatchObject(OK);
    expect([stage("s2").format, matchesOf("s2").length, fake.db.Team.length, fake.db.TeamMember.length]).toEqual(["Match Play", 0, 0, 0]);
  });

  it("singles to four-ball asks the same, of single players", async () => {
    await pick("s3", false);
    expect(await tournament.setStageFormat("s3", "Four-Ball")).toMatchObject({
      headline: "This makes the session four-ball.", says: "Its 6 matches are for single players, so they are taken out and you pick again.", keepLabel: "Match Play",
    });
    expect(matchesOf("s3")).toHaveLength(6);
  });

  it("a yes to three is not a yes to four: one more picked while it waited is asked again", async () => {
    await pick("s2", false);
    meanwhile(() => void fake.add("Match", { eventId: "e", stageId: "s2", groupId: "A", round: 4, playerAId: "", playerBId: "" }));
    expect(await tournament.setStageFormat("s2", "Match Play", true, 3)).toMatchObject({ ok: false, needsConfirm: true, matches: 4 });
    // Nor is a bare yes, which names no number.
    expect(await tournament.setStageFormat("s2", "Match Play", true)).toMatchObject({ ok: false, needsConfirm: true });
    expect([stage("s2").format, matchesOf("s2").length]).toEqual(["Four-Ball", 4]);
  });

  it("announced: refused, and it says where to take it back", async () => {
    await pick("s2");
    expect(await tournament.setStageFormat("s2", "Match Play", true, 3)).toEqual(no("The lineup is announced. Take it back on Team cup first."));
    expect([stage("s2").format, matchesOf("s2").length]).toEqual(["Four-Ball", 3]);
  });

  it("the same number a side: four-ball to foursomes keeps its three pairs, announced or not, and asks nothing", async () => {
    await pick("s2");
    expect(await tournament.setStageFormat("s2", "Foursomes")).toMatchObject(OK);
    const s = (await board()).sessions[1];
    expect([s.kind, s.matches.length, s.matches.every((m) => m.a.length === 2)]).toEqual(["Foursomes", 3, true]);
  });

  it("nine made eighteen takes 7&6, and eighteen cut to nine ends 3&2: the matches follow the session", async () => {
    stage("s3").holes = 9;
    await pick("s3");
    expect(await tournament.setStageHoles("s3", 18)).toEqual(OK);
    event().status = "live";
    // With the match's number: what the page's next press says it has seen (`OrderAnswer`).
    expect(await tournament.applyMatchResult(matchesOf("s3")[0].id as string, "A", "7&6")).toEqual({ ...OK, writeNo: expect.any(Number) });

    setUpCup(fake);
    await pick("s3");
    expect(await tournament.setStageHoles("s3", 9)).toEqual(OK);
    event().status = "live";
    await tournament.saveMatchHoles(matchesOf("s3")[0].id as string, ["A", "A", "A", "H", "H", "H", "H", null, null] as never);
    expect((await board()).sessions[2].matches[0].state.label).toBe("3&2");
  });

  it("a ball picked up while the press waited is a start: the holes and the format stay", async () => {
    await pick("s2", false);
    const m = matchesOf("s2")[0];
    const says = no("One of its matches has scores in it. Clear that match on Score entry first.");
    const pickUp = () =>
      void fake.add("TeamScorecard", {
        eventId: "e", stageId: "s2", teamId: m.teamAId, matchId: m.id, playerId: "A1",
        strokes: JSON.stringify(Array(18).fill(null)), pickedUp: JSON.stringify([true, ...Array(17).fill(false)]),
      });
    for (const press of [() => tournament.setStageHoles("s2", 9), () => tournament.setStageFormat("s2", "Match Play", true, 3)]) {
      fake.db.TeamScorecard = [];
      meanwhile(pickUp);
      expect(await press()).toEqual(says);
    }
    expect([stage("s2").holes, stage("s2").format, matchesOf("s2").length]).toEqual([18, "Four-Ball", 3]);
  });

  it("Every round leaves a session that would lose its lineup, and does not say play has begun in it", async () => {
    await pick("s2", false);
    expect(leftByApply(await tournament.setStageFormat("s2", "Match Play"))).toBe("refused");
    expect(leftByApply(await tournament.setStageFormat("s2", "Foursomes"))).toBeNull();
    // CONTROL: a question over the round's cards is play begun; a plain refusal is not.
    expect(leftByApply({ ok: false, needsConfirm: true, cards: 4 })).toBe("scored");
    expect([leftByApply(no("zz")), leftByApply(undefined)]).toEqual(["refused", null]);
    expect(readSource("src/components/StagesClient.tsx")).toMatch(/const left = leftByApply\(r\);/);
  });

  it("with one stroke in, both are refused and the stroke stays", async () => {
    await pick("s3");
    fake.add("MatchScorecard", { eventId: "e", matchId: matchesOf("s3")[0].id, slot: "A", strokes: JSON.stringify([4, ...Array(17).fill(null)]) });
    expect(await tournament.setStageHoles("s3", 9)).toMatchObject({ ok: false });
    expect(await tournament.setStageFormat("s3", "Four-Ball", true, 6)).toMatchObject({ ok: false });
    expect([stage("s3").holes, matchesOf("s3").length, fake.db.MatchScorecard.length]).toEqual([18, 6, 1]);
  });
});

describe("the words and the questions are in one place", () => {
  it("each sentence is written once in the app, in domain/cup-lineup.ts, and Rounds & formats draws the server's question", () => {
    for (const f of ["src/app/actions/cup.ts", "src/app/actions/teams.ts", "src/app/actions/tournament.ts", "src/lib/services/cup-lineup.ts", "src/components/CupLineup.tsx", "src/components/TeamsClient.tsx"]) {
      expect(readSource(f), f).not.toMatch(/has scores in it, so it stays|is under way, so its lineup|on one team\. Remove|pairs are the cup lineup|The lineup is announced\./);
    }
    const control = readSource("src/components/rounds/RoundFormatControl.tsx");
    expect(control).toMatch(/headline=\{rescore\.kind === "format" \? rescore\.headline : undefined\}/);
    expect(control).toMatch(/rescore\.keepLabel \?\? stage\.format/);
    expect(readSource("src/components/rounds/use-round-ctx.tsx")).toMatch(/if \(p\.kind === "format"\) return commitFormat\(p\.format, p\.matches\);/);
  });
});
