import { beforeEach, describe, expect, it, vi } from "vitest";
import { DRAWN_SINCE, NO_MATCH_IN_IT, NOT_DRAWN_SAVE } from "./league-card-words";

/**
 * A SAVE THAT NAMES NO MATCH IN A LEAGUE WEEK IS ANSWERED IN THE SIGNED WORDS (29 Dec 2026), through the real action, over the database
 * in memory; and the guide and the Help say to draw first. The words: `league-card-words.ts`. What is stored, and the table, are held on
 * real rows by `a-league-card-waits-for-its-draw.audit.test.ts`.
 *
 * Every row says RED: wrong when written, run.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const at = vi.hoisted(() => ({ session: { userId: "u", accountId: "a", name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin", eventId: "e", organizationId: "o", guest: null } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("@/lib/auth", async (original) => ({ ...(await original<object>()), getSession: async () => at.session }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { setUpLeague } = await import("./league-season-fixture");
const { drawLeagueWeek } = await import("@/app/actions/league");
const { saveTeamScorecard } = await import("@/app/actions/tournament");

type Row = Record<string, unknown>;
const four = new Array<number | null>(9).fill(4);
/** Weeks 1 and 2 stand empty, and Week 3 is zz A's pairs against zz B's; none is drawn. The fixture names three pairs a club. */
function theLeague({ keep = { A: 1, B: 1 }, ...event }: Row & { keep?: Record<string, number> } = {}) {
  setUpLeague(fake, [[], [], ["AB ..."]], { leaguePairs: 1, launchedAt: new Date("2026-12-12T10:00:00Z"), scoreEntryBy: "players", ...event }, false);
  for (const s of fake.db.Stage) s.matchKeptBy = "cards";
  // The other clubs are not in this week, and nothing here is about them.
  fake.db.Group = fake.db.Group.filter((g: Row) => ["A", "B", "car"].includes(String(g.id)));
  const kept = (id: unknown) => Number(String(id).slice(3)) < (keep[String(id)[2]] ?? 0);
  fake.db.Team = fake.db.Team.filter((t: Row) => kept(t.id));
  fake.db.TeamMember = fake.db.TeamMember.filter((m: Row) => kept(m.teamId));
}
const theDesk = () => Object.assign(at.session, { name: "zz Sec", email: "sec@example.invalid", role: "admin", viewRole: "admin" });
const thePlayer = (id: string) => Object.assign(at.session, { name: `zz ${id}`, email: `${id}@example.invalid`, role: "player", viewRole: "player" });
const draws = async () => {
  theDesk();
  expect(await drawLeagueWeek("s2"), "STAGING: the week was drawn").toMatchObject({ ok: true });
};

beforeEach(() => {
  theDesk();
  theLeague();
});

const READERS = [
  { who: "the desk", key: "staff", signsIn: theDesk },
  { who: "a player of zz A", key: "player", signsIn: () => thePlayer("A0") },
] as const;

/** What the action answers. The screen puts the player's name in front of it. */
const saves = async (teamId: string, playerId: string) => {
  const answer = await saveTeamScorecard(teamId, playerId, "", four);
  return { ok: answer.ok, says: answer.error ?? "" };
};
const refused = (says: string) => ({ ok: false, says });

describe("a save that names no match, in the signed words", () => {
  it.each(READERS)("RED $who, the week not drawn", async ({ key, signsIn }) => {
    signsIn();
    expect(await saves("s2A0", "A0")).toEqual(refused(NOT_DRAWN_SAVE[key]("Week 3")));
  });

  it.each(READERS)("RED $who, the week drawn since the page was opened", async ({ signsIn }) => {
    await draws();
    signsIn();
    expect(await saves("s2A0", "A0")).toEqual(refused(DRAWN_SINCE("Week 3")));
  });

  // zz A named two pairs and one was asked for: the second is in no match, and zz B is not short.
  it.each([READERS[0], { ...READERS[1], signsIn: () => thePlayer("A2") }])("RED $who, a pair in no match of the week", async ({ key, signsIn }) => {
    theLeague({ keep: { A: 2, B: 1 } });
    await draws();
    signsIn();
    expect(await saves("s2A1", "A2")).toEqual(refused(NO_MATCH_IN_IT[key]("zz A pair 2", "Week 3")));
  });

  // Two were asked for and zz B named one: zz A's second pair wins its match without a card.
  it.each([READERS[0], { ...READERS[1], signsIn: () => thePlayer("A2") }])("RED $who, a pair with nobody to play: before their meeting has a score, and after", async ({ key, signsIn }) => {
    theLeague({ keep: { A: 2, B: 1 }, leaguePairs: 2 });
    await draws();
    signsIn();
    expect(await saves("s2A1", "A2")).toEqual(refused(NO_MATCH_IN_IT[key]("zz A pair 2", "Week 3")));
    theDesk();
    expect((await saveTeamScorecard("s2A0", "A0", String(fake.db.Match[0].id), four)).ok, "STAGING: the meeting has a score").toBe(true);
    signsIn();
    expect(await saves("s2A1", "A2")).toEqual(refused(NO_MATCH_IN_IT[key]("zz A pair 2", "Week 3")));
  });
});

describe("the written help", () => {
  it("RED the organizer's guide: draw first, and a medal day for pairs is a tournament of its own", async () => {
    const guide = JSON.stringify(await import("@/lib/guide-steps"));
    expect(guide).toContain("Draw the week before you enter its scores. Until then, keep the paper cards.");
    expect(guide).toContain("Every round in pairs in a league counts as a week of matches. Make a medal day for pairs a tournament of its own.");
  });
  it("RED the player's Help: scores go in once the week is drawn", async () => {
    expect(JSON.stringify(await import("@/lib/player-help"))).toContain("Scores go in once the week is drawn. Until then, keep a paper card.");
  });
});
