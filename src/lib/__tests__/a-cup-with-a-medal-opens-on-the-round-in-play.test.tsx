import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NOT_PLAYED, won } from "./cut-fixture";
import { drawnWords } from "./drawn-words";
import { FIELD, nine, seed } from "./medal-fixture";

/**
 * A TEAM CUP THAT ALSO HOLDS A MEDAL OPENS ON THE ROUND IN PLAY (ruling 5 of RD-08, 14 Dec 2026), on the four screens that show it:
 * the organizer's board, the public link, the clubhouse TV and the phone's Board tab. Each is drawn here, whole.
 *
 *   while the medal is played     its own table, "Round 2, Medal (net). Own result, not in the cup.", and "The cup" one press away
 *   before it, and after it       the cup, with the medal in the picker
 *   a cup of sessions alone       the cup at every state, with nothing to pick
 *   two medals scored one way     one competition of 36 holes, as on the prize list: their total, under "Rounds 2 and 3"
 * The cup's score is the same with the medal and without it.
 *
 * BY HAND. Two teams, A and B; a1 to a4 each beat b1 to b4, so the cup is 4 to 0. The medal (`medal-fixture.ts`, net): b1 66, so two
 * of them 132. The same card in Stableford off 12 strokes, one on each of the first twelve holes: a net four on six of them (2 points)
 * and a net three on the other six (3), then six pars (2): 12, 18 and 12, 42 points.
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
const ORGANIZER = { ...VIEWER, role: "admin", viewRole: "admin" };
vi.mock("@/lib/page-helpers", () => ({ requirePlayingViewer: async () => VIEWER, requireState: async () => ({ session: ORGANIZER, state: (await (await import("@/lib/services/tournament")).loadEventState("e"))! }) }));
// The redesigned board, which has a Team cup tab, as a request that shows it is answered.
vi.mock("@/lib/services/screens-shown", async (orig) => ({
  ...(await orig<object>()),
  screensShownFor: async () => new Set(["leaderboard"]),
  previewModeNow: async () => null,
  keepingPreview: async (path: string) => path,
}));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));
// The share picture: what it is asked to draw, without drawing it.
vi.mock("next/og", () => ({ ImageResponse: class { constructor(readonly drawn: unknown) {} } }));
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
const { default: BoardWithTabs } = await import("@/app/(app)/leaderboard/views/page");
const { default: SharePicture } = await import("@/app/live/[token]/opengraph-image");
const { loadEventState } = await import("@/lib/services/tournament");
const { liveBoard } = await import("@/lib/services/live-board");
const { cupBoard } = await import("@/lib/services/cup");

const DAY = new Date("2026-12-12T18:00:00Z");
const MEDAL = { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" };
const STABLEFORD = { type: "Stroke Play Round", format: "Stableford", scoringBasis: "net" };
const SCRAMBLE = { type: "Stroke Play Round", format: "Scramble", scoringBasis: "net" };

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
    if (round === MEDAL || round === STABLEFORD) cards.forEach((c) => fake.add("Scorecard", { ...c, id: `${stageId}-${c.playerId}`, stageId }));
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
    cup([{ round: MEDAL, closedAt: null }]);
    Object.assign(fake.db.Event[0], { status: "completed", completedAt: DAY });
    expect(await reads(screen), "the event completed, the medal never closed").toEqual(onTheCup(screen));
  });

  it("offers no way to a cup that is not set up: three flights are not two teams, so there is none to open", async () => {
    cup([{ round: MEDAL, closedAt: null }]);
    fake.add("Group", { id: "C", eventId: "e", name: "C", position: 2 });
    expect((await cupBoard("e")).ok, "CONTROL: the cup has no answer").toBe(false);
    expect((await reads(screen)).line).toBe(HEADING);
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

it("the redesigned board's Team cup tab, there while the medal is on show, is the cup", async () => {
  cup([{ round: MEDAL, closedAt: null }]);
  const tab = async (view?: string, round?: string) => {
    const html = renderToStaticMarkup(await BoardWithTabs({ searchParams: Promise.resolve({ view, round }) }));
    return { tab: html.includes('data-board-view="cup"'), cup: html.includes('id="cup-score"'), medal: html.includes('data-own-result=""') };
  };
  expect(await tab(), "CONTROL: it opens on the medal, with the tab beside it").toEqual({ tab: true, cup: false, medal: true });
  expect(await tab("cup")).toEqual({ tab: true, cup: true, medal: false });
  expect(await tab("cup", "s1"), "the medal's round left in the address").toEqual({ tab: true, cup: true, medal: false });
});

it("the picture that goes with a shared link shows what the link opens on: the medal while it is played, then the cup", async () => {
  const picture = async () => {
    const { drawn } = (await SharePicture({ params: Promise.resolve({ token: "zz" }) })) as unknown as { drawn: ReactElement };
    const words = drawnWords(renderToStaticMarkup(drawn));
    return { leader: words.includes("b1"), cup: words.includes("Open the board for the match scores.") };
  };
  cup([{ round: MEDAL, closedAt: null }]);
  expect(await picture()).toEqual({ leader: true, cup: false });
  cup([{ round: MEDAL, closedAt: DAY }]);
  expect(await picture(), "closed").toEqual({ leader: false, cup: true });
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

  const opened = async (stageId = "") => {
    const board = (await liveBoard("e", stageId))!;
    const first = board.rows[0];
    return [board.ownResult, board.shownStageId, first.name, board.isStableford ? first.points : first.net];
  };
  const TWO_MEDALS = "Rounds 2 and 3, Medal (net). Own result, not in the cup.";

  it("two medals scored one way: one competition of 36 holes, as on the prize list, and still not in the cup", async () => {
    cup([{ round: MEDAL, closedAt: DAY }, { round: MEDAL, closedAt: null }]);
    expect(await opened()).toEqual([TWO_MEDALS, "s2", "zz b1", 132]);
    expect(await opened("s1"), "the first of them picked").toEqual([TWO_MEDALS, "s1", "zz b1", 132]);
    expect((await liveBoard("e"))!.cupRounds.map((r) => r.stageId)).toEqual(["overall", "s1", "s2"]);
    const beside = await cupBoard("e");
    cup([]);
    const without = await cupBoard("e");
    expect(beside.ok && beside.board.tally, "the cup's score").toEqual(without.ok && without.board.tally);
  });

  it("CONTROL: a medal and a Stableford are two ways of scoring, so each opens its own table", async () => {
    cup([{ round: MEDAL, closedAt: DAY }, { round: STABLEFORD, closedAt: null }]);
    expect(await opened()).toEqual(["Round 3, Stableford. Own result, not in the cup.", "s2", "zz b1", 42]);
    expect(await opened("s1")).toEqual(["Round 2, Medal (net). Own result, not in the cup.", "s1", "zz b1", 66]);
  });

  it("two medals and a Stableford: the medals' total on either medal, and the Stableford on its own", async () => {
    cup([{ round: MEDAL, closedAt: DAY }, { round: MEDAL, closedAt: DAY }, { round: STABLEFORD, closedAt: null }]);
    expect(await opened()).toEqual(["Round 4, Stableford. Own result, not in the cup.", "s3", "zz b1", 42]);
    expect(await opened("s1")).toEqual([TWO_MEDALS, "s1", "zz b1", 132]);
    expect(await opened("s2")).toEqual([TWO_MEDALS, "s2", "zz b1", 132]);
  });

  it("a scramble beside the cup, which has no player's card, opens the board the same way", async () => {
    cup([{ round: SCRAMBLE, closedAt: null }]);
    expect(await reads("the public link")).toEqual({ cup: false, line: "Round 2, Scramble. Own result, not in the cup.The cup", options: ["overall", "s1"], on: "s1" });
    cup([{ round: SCRAMBLE, closedAt: DAY }]);
    expect(await reads("the public link"), "closed").toEqual(onTheCup("the public link"));
  });

  // A round robin files no card at all: what begins it is a hole on a match.
  it("a round robin beside the cup, which has no card, opens the board once a match has a hole, and not when it is only drawn", async () => {
    const roundRobin = (holes: string, closedAt: Date | null) => {
      cup([{ round: { type: "Round Robin", format: "Match Play" }, closedAt }]);
      fake.add("Match", { eventId: "e", stageId: "s1", groupId: "A", round: 1, playerAId: "a1", playerBId: "a2", holes, scoreStatus: "approved" });
    };
    roundRobin(NOT_PLAYED, null);
    expect(await reads("the public link"), "drawn, nobody out").toEqual(onTheCup("the public link"));
    roundRobin(won("A"), null);
    const inPlay = await reads("the public link");
    expect([inPlay.cup, inPlay.on], "in play").toEqual([false, "s1"]);
    expect(inPlay.line).toMatch(/^Round 2, .*Own result, not in the cup\./);
    roundRobin(won("A"), DAY);
    expect(await reads("the public link"), "closed").toEqual(onTheCup("the public link"));
  });
});
