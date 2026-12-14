import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { won } from "./cut-fixture";
import { drawnWords } from "./drawn-words";
import { FIELD, nine, seed } from "./medal-fixture";
import { readSource } from "./source";

/**
 * A TEAM CUP THAT ALSO HOLDS A MEDAL OPENS ON THE ROUND IN PLAY (ruling 5 of RD-08, 14 Dec 2026), on the four screens that show it:
 * the organizer's board, the public link, the clubhouse TV and the phone's Board tab. Each is drawn here, whole.
 *
 *   while the medal is played     its own table, "Round 2, Medal (net). Own result, not in the cup.", and "The cup" one press away
 *   before it, and after it       the cup, with the medal in the picker
 *   a cup of sessions alone       the cup at every state, with nothing to pick
 * The cup's score is the same with the medal and without it.
 *
 * BY HAND. Two teams, A and B; a1 to a4 each beat b1 to b4, so the cup is 4 to 0. The medal (`medal-fixture.ts`, net): b1 66.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirected to ${to}`); },
  notFound: () => { throw new Error("not found"); },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/leaderboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const VIEWER = { userId: "u", name: "zz Sec", email: "b1@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o", guest: null };
vi.mock("@/lib/page-helpers", () => ({ requirePlayingViewer: async () => VIEWER }));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));
// The word "Live" beside the heading, and nothing about which board opens.
vi.mock("@/lib/services/event-next", async (orig) => ({ ...(await orig<object>()), eventNextFor: async () => null }));
// Not about which board opens, and each a component that waits, which a plain drawing cannot.
vi.mock("@/components/CommentaryFeed", () => ({ CommentaryFeed: () => null }));
vi.mock("@/components/CommentaryPanel", () => ({ CommentaryPanel: () => null }));
vi.mock("@/components/PublicContests", () => ({ PublicContests: () => null }));
vi.mock("@/components/DemoClubLabel", () => ({ DemoClubLabel: () => null }));

const { defaultBoard } = await import("@/app/(app)/leaderboard/default-board");
const { PublicBoard, boardEventOf } = await import("@/components/PublicBoard");
const { default: PhoneBoard } = await import("@/app/(player)/me/board/page");
const { loadEventState } = await import("@/lib/services/tournament");
const { liveBoard } = await import("@/lib/services/live-board");
const { cupBoard } = await import("@/lib/services/cup");

const DAY = new Date("2026-12-12T18:00:00Z");
const MEDAL = { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" };
const SCRAMBLE = { type: "Stroke Play Round", format: "Scramble", scoringBasis: "net" };
const ORGANIZER = { ...VIEWER, role: "admin", viewRole: "admin" };

/** The cup, and the rounds beside it. Every session is over; a medal has its cards unless `noCards`. */
function cup(beside: { round: object; closedAt: Date | null; noCards?: boolean }[]) {
  seed(fake, {
    flights: ["A", "B"],
    field: FIELD.filter(([, flight]) => flight !== "C"),
    event: { format: "match", leaderboardVisibility: "public" },
    stage: { type: "Team Session", format: "Match Play", lineupPublished: true },
  });
  const cards = fake.db.Scorecard;
  fake.db.Scorecard = [];
  ["1", "2", "3", "4"].forEach((i, at) =>
    fake.add("Match", { eventId: "e", stageId: "s0", groupId: "A", round: at + 1, playerAId: `a${i}`, playerBId: `b${i}`, holes: won("A"), scoreStatus: "approved" }),
  );
  beside.forEach(({ round, closedAt, noCards }, i) => {
    const stageId = `s${i + 1}`;
    fake.add("Stage", { id: stageId, eventId: "e", position: i + 1, holes: 18, handicapAllowance: 100, closedAt, ...round });
    if (noCards) return;
    if (round === MEDAL) cards.forEach((c) => fake.add("Scorecard", { ...c, id: `${stageId}-${c.playerId}`, stageId }));
    if (round === SCRAMBLE) {
      [["a1", "a2"], ["b1", "b2"]].forEach((members, n) => {
        const teamId = `${stageId}-t${n}`;
        fake.add("Team", { id: teamId, eventId: "e", stageId, name: `zz side ${n}`, seed: n + 1 });
        members.forEach((playerId, position) => fake.add("TeamMember", { teamId, playerId, position }));
        fake.add("TeamScorecard", { eventId: "e", stageId, teamId, playerId: "", strokes: JSON.stringify([...nine(34 + n), ...nine(36)]) });
      });
    }
  });
}

const SCREENS = {
  "the organizer's board": async (round?: string) => renderToStaticMarkup(await defaultBoard(ORGANIZER as never, (await loadEventState("e"))!, { round })),
  "the public link": async (round?: string) =>
    renderToStaticMarkup(await PublicBoard({ event: boardEventOf(fake.db.Event[0] as never), round, clubhouse: false, reportHref: null })),
  "the clubhouse TV": async (round?: string) =>
    renderToStaticMarkup(await PublicBoard({ event: boardEventOf(fake.db.Event[0] as never), round, clubhouse: true, reportHref: null })),
  "the phone's Board tab": async (round?: string) => renderToStaticMarkup(await PhoneBoard({ searchParams: Promise.resolve({ round }) })),
};
type Screen = keyof typeof SCREENS;
const ALL = Object.keys(SCREENS) as Screen[];

/** What a person reads: whether the cup's score is on the screen, the line over a round's own table, and the picker with what it stands on. */
async function reads(screen: Screen, round?: string) {
  const html = await SCREENS[screen](round);
  const line = html.split('data-own-result=""')[1]?.split("</div>")[0];
  const picker = html.split('data-view-picker="url"')[1]?.split("</select>")[0] ?? "";
  return {
    cup: html.includes('id="cup-score"'),
    line: line === undefined ? "" : drawnWords(`<i${line}`).trim(),
    options: [...picker.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]),
    on: picker.match(/<option value="([^"]*)" selected=""/)?.[1] ?? "",
  };
}
const HEADING = "Round 2, Medal (net). Own result, not in the cup.";
/** The TV has nobody to press anything, so no press and no picker. */
const onTheMedal = (screen: Screen) =>
  screen === "the clubhouse TV"
    ? { cup: false, line: HEADING, options: [], on: "" }
    : { cup: false, line: `${HEADING}The cup`, options: ["overall", "s1"], on: "s1" };
const onTheCup = (screen: Screen) => ({ cup: true, line: "", options: screen === "the clubhouse TV" ? [] : ["overall", "s1"], on: screen === "the clubhouse TV" ? "" : "overall" });

describe.each(ALL)("%s of a team cup that also holds a medal", (screen) => {
  it("opens on the medal while it is played, under its own line, with the cup one press away", async () => {
    cup([{ round: MEDAL, closedAt: null }]);
    expect(await reads(screen)).toEqual(onTheMedal(screen));
    expect(await reads(screen, "overall"), "pressed").toEqual(onTheCup(screen));
  });

  it("opens on the cup before the medal has begun and once it is closed, and shows the medal when it is picked", async () => {
    cup([{ round: MEDAL, closedAt: null, noCards: true }]);
    expect(await reads(screen), "not begun").toEqual(onTheCup(screen));
    cup([{ round: MEDAL, closedAt: DAY }]);
    expect(await reads(screen), "closed").toEqual(onTheCup(screen));
    expect(await reads(screen, "s1"), "picked").toEqual(onTheMedal(screen));
  });

  it("CONTROL: a cup of sessions alone opens on the cup, over and while it is played, with nothing to pick", async () => {
    const alone = { cup: true, line: "", options: [], on: "" };
    cup([]);
    expect(await reads(screen), "its session closed").toEqual(alone);
    Object.assign(fake.db.Stage[0], { closedAt: null });
    expect(await reads(screen), "its session in play").toEqual(alone);
    fake.db.Match = [];
    expect(await reads(screen), "nothing played").toEqual(alone);
  });
});

it("the redesigned board's Team cup tab, there while the medal is on show, is the cup", () => {
  expect(readSource("src/app/(app)/leaderboard/views/page.tsx")).toContain('asked === "cup" ? { round: OVERALL_VIEW } : params');
});

describe("the medal beside the cup", () => {
  it("is ranked on its own cards, and the cup's score is what it was without it", async () => {
    cup([]);
    const without = await cupBoard("e");
    cup([{ round: MEDAL, closedAt: null }]);
    const beside = await cupBoard("e");
    expect(beside.ok && without.ok && beside.board.tally).toEqual(without.ok && without.board.tally);
    expect(without.ok, "CONTROL: the cup answered").toBe(true);
    const board = (await liveBoard("e"))!;
    expect([board.shownStageId, board.isStroke, board.rows[0].name]).toEqual(["s1", true, "zz b1"]);
  });

  it("two medals: each is its own competition, and neither is added to the other", async () => {
    cup([{ round: MEDAL, closedAt: DAY }, { round: MEDAL, closedAt: null }]);
    const board = (await liveBoard("e"))!;
    expect([board.ownResult, board.shownStageId]).toEqual(["Round 3, Medal (net). Own result, not in the cup.", "s2"]);
    // b1's one net 66, and not 132 over the two.
    expect([board.rows[0].name, board.rows[0].net]).toEqual(["zz b1", 66]);
    expect(board.cupRounds.map((r) => r.stageId)).toEqual(["overall", "s1", "s2"]);
  });

  it("a scramble beside the cup, which has no player's card, opens the board the same way", async () => {
    cup([{ round: SCRAMBLE, closedAt: null }]);
    expect(await reads("the public link")).toEqual({ cup: false, line: "Round 2, Scramble. Own result, not in the cup.The cup", options: ["overall", "s1"], on: "s1" });
    cup([{ round: SCRAMBLE, closedAt: DAY }]);
    expect(await reads("the public link"), "closed").toEqual(onTheCup("the public link"));
  });
});
