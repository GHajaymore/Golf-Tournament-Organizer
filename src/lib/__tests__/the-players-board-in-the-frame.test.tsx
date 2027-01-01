import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { readSource } from "./source";
import { seed } from "./medal-fixture";
import { rankedScore } from "../domain/ranked-score";
import type { StandingRow } from "@/components/LeaderboardTable";
import { PLAYER_BOARD_CSS } from "@/components/player-board-sheet";

/**
 * THE PLAYER'S BOARD IN THE NEW FRAME (page 88): WHAT THE SERVER'S OWN MARKUP CAN PROVE.
 *
 * `/me/board` is drawn in the new look only while the frame's one switch shows it (`playerFrameShown`); there is no second switch.
 * Off, the page and the list are today's markup, which the first block holds. On: one band for every way out of the page, what was
 * said in a box of one height, my line wherever I stand, and a working that names its player. What only a browser can answer (a
 * score arriving under an open working, a new line moving no row, 320 wide) is `e2e/player-board-calm.spec.ts`.
 *
 * The medal is `medal-fixture.ts`: twelve in three flights, net, b1 first on 66. The viewer is b1, the leader, whom today's board
 * gives no line of his own (it is drawn from sixth down), and the new one does.
 */
const at = vi.hoisted(() => ({ search: "" }));
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirected to ${to}`); },
  notFound: () => { throw new Error("not found"); },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/me/board",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map([["x-search", at.search]]), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
const VIEWER = { userId: "u", name: "zz b1", email: "b1@example.invalid", role: "player", viewRole: "player", eventId: "e", organizationId: "o", guest: null };
vi.mock("@/lib/page-helpers", () => ({ requirePlayingViewer: async () => VIEWER }));
vi.mock("@/lib/services/entitlements", async (orig) => ({ ...(await orig<object>()), organizationAllows: async () => true }));
// A component that waits, which a plain drawing cannot: a mark in its place that says which look it was asked for.
vi.mock("@/components/CommentaryFeed", async (orig) => ({ ...(await orig<object>()), CommentaryFeed: ({ calm }: { calm?: boolean }) => <i data-said={String(calm)} /> }));

const { default: PhoneBoard } = await import("@/app/(player)/me/board/page");
const { PlayerLeaderboard, SCORES_WAIT_WORDS } = await import("@/components/PlayerLeaderboard");
const { CommentaryFeed } = await vi.importActual<typeof import("@/components/CommentaryFeed")>("@/components/CommentaryFeed");

const FRAME = "?stepper=1&build=1";
const BOARD = "src/app/(player)/me/board/page.tsx";

/** The page as the phone is sent it, with the frame's switch off or at its preview address. */
async function page(frame: boolean, event: Record<string, unknown> = {}) {
  seed(fake, { event: { leaderboardVisibility: "participants", ...event } });
  at.search = frame ? FRAME : "";
  return renderToStaticMarkup(await PhoneBoard({ searchParams: Promise.resolve({}) }));
}

const row = (over: Partial<StandingRow>): StandingRow =>
  ({
    id: "p1", rank: 1, ranked: true, started: true, name: "zz Ann Doyle", flight: "—",
    advancing: false, tiedAtCut: false, record: "", diff: "", pts: "", played: 0, wins: 0,
    ties: 0, losses: 0, gross: 70, net: 70, toPar: -2, parKnown: true, points: 0,
    thru: 18, holesOwed: 18, ...over,
  }) as StandingRow;
const LEADER = row({});
const list = (rows: StandingRow[], props: { calm?: boolean; youId?: string; beforePlay?: boolean } = {}) =>
  renderToStaticMarkup(<PlayerLeaderboard isStroke isStableford={false} rows={rows} holes={18} unit="strokes" cutNote="" {...props} />);

/** My line, as its four boxes: "You", my place, what my card says, my score. Null when it is not drawn. */
function myLine(html: string): string[] | null {
  const block = html.split('class="pb-me"')[1]?.split("</div>")[0];
  return block === undefined ? null : [...block.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]);
}
const scoreOf = (r: StandingRow) => rankedScore(r, { isStroke: true, isStableford: false, isNet: false }).text;

describe("with the frame's switch off the Board is today's", () => {
  it("the page asks the layout's own switch, once, and sends its sheet nowhere else", () => {
    const src = readSource(BOARD);
    expect(src).toContain('const calm = playerFrameShown((await headers()).get("x-search") ?? "");');
    expect(src.split("playerFrameShown(").length - 1, "one question").toBe(1);
    expect(src.split("PLAYER_BOARD_CSS").length - 1, "the import and the one use").toBe(2);
    expect(src).toContain('const frame = calm ? "pb" : undefined;');
    expect(src).not.toMatch(/components\/(room|boards)\//);
  });

  it("the page: no class, sheet or band of the new look; today's heading, and what was said asked for as today", async () => {
    const html = await page(false);
    expect(html, "CONTROL: the board drew").toContain("zz b1");
    expect(html).not.toMatch(/class="pb[-"]/);
    expect(html).not.toContain("<style");
    expect(html).toContain('<h1 style="font-family:var(--font-heading);font-size:24px;margin:0">Board</h1>');
    expect(html).toContain('<i data-said="false"></i>');
    expect(html.startsWith("<div><div style="), "the page opens on today's round label").toBe(true);
    // The leader has no line of his own today: it is drawn from sixth down.
    expect(html).not.toContain(">You<");
    expect(html).not.toMatch(/<span class="why-says" role="note"><strong>/);
  });

  it("the list: told nothing, and told the frame is off, it is one markup, with no name in a working", () => {
    const rows = [LEADER, ...["p2", "p3", "p4", "p5", "p6"].map((id, i) => row({ id, name: `zz ${id}`, rank: i + 2, toPar: i }))];
    const today = list(rows, { youId: "p6" });
    expect(today).toBe(list(rows, { youId: "p6", calm: false }));
    expect(today, "CONTROL: sixth has a line today").toContain(">You<");
    expect(today).not.toMatch(/class="pb[-"]/);
    expect(list(rows, { youId: "p5" }), "fifth has none today").not.toContain(">You<");
  });
});

describe("in the frame: one band, one order", () => {
  it("the band names the round small, then Board, with Rules at the right; then what was said, then the list", async () => {
    const html = await page(true);
    expect(html.startsWith('<div class="pb"><style>'), "the page does not open on its class and its sheet").toBe(true);
    expect(html).toContain(PLAYER_BOARD_CSS.trim().split("\n")[0].slice(0, 60));
    expect(html).toMatch(/<div class="pb-band"><div><small>[^<]+<\/small><h1>Board<\/h1><\/div><a [^>]*href="\/me\/rules"/);
    expect(html.split("<h1").length - 1, "one heading").toBe(1);
    const order = ['class="pb-band"', '<i data-said="true"></i>', 'class="pb-me"', "<ol "].map((part) => html.indexOf(part));
    expect(order.every((n) => n > -1), `CONTROL: each part is drawn (${order})`).toBe(true);
    expect([...order].sort((a, b) => a - b), "the band, what was said, my line, the list").toEqual(order);
  });

  it("the leader has his line, and a working's first line is its player's name", async () => {
    const html = await page(true);
    expect(myLine(html)?.[0]).toBe("You");
    expect(myLine(html)?.[1], "b1 is first, alone").toBe("1");
    expect(html, "CONTROL: the board has workings").toContain('class="why-says"');
    const named = [...html.matchAll(/<span class="why-says" role="note">(<strong>([^<]*)<\/strong>)?/g)];
    expect(named.length).toBeGreaterThan(0);
    for (const m of named) expect(m[2], "a working with no name over it").toMatch(/^zz [abc][1-4]$/);
  });

  it("the board not open to players: the sentence under the band, and no list", async () => {
    const html = await page(true, { leaderboardVisibility: "staff" });
    expect(html).toMatch(/<div class="pb-band"><div><h1>Board<\/h1><\/div>/);
    expect(html).toContain("published standings for this tournament yet.");
    expect(html).not.toContain("<ol ");
    expect(html).not.toContain('class="pb-me"');
    expect(html).not.toContain("zz b2");
    // CONTROL: open to players, the same page has its list.
    expect(await page(true)).toContain("<ol ");
  });
});

describe("my line: one height, wherever I stand, and Golf's words when I am out of it", () => {
  it("being played: my place, how far round, my score", () => {
    const me = row({ id: "me", name: "zz Me", rank: 2, thru: 14, toPar: 3 });
    expect(myLine(list([LEADER, me], { calm: true, youId: "me" }))).toEqual(["You", "2", "thru 14", scoreOf(me)]);
    expect(scoreOf(me), "CONTROL: the score is a figure").not.toBe("");
  });

  it("before a shot: no place and no score", () => {
    const me = row({ id: "me", name: "zz Me", rank: 0, ranked: false, started: false, thru: 0 });
    expect(myLine(list([LEADER, me], { calm: true, youId: "me" }))).toEqual(["You", "–", "not started", "–"]);
  });

  it("missed the cut: the word my row carries, no place, no thru, and my total stays", () => {
    // A cut that keeps its figure: the total is in the word itself, on my row and on my line, and the score's box is the row's dash.
    const me = row({ id: "me", name: "zz Me", rank: 2, cutScore: "150", toPar: 6 });
    const html = list([LEADER, me], { calm: true, youId: "me" });
    expect(myLine(html)).toEqual(["You", "", "missed the cut (150)", "–"]);
    expect(html.split("missed the cut (150)").length - 1, "my line and my row say it in one word").toBeGreaterThanOrEqual(2);
    // A cut after a round, with no place: the word alone, and the total I made stays in its box.
    const after = row({ id: "me", name: "zz Me", rank: 0, ranked: false, missedCut: "Round 1", toPar: 6 });
    expect(myLine(list([LEADER, after], { calm: true, youId: "me" }))).toEqual(["You", "", "missed the cut", scoreOf(after)]);
    expect(scoreOf(after), "CONTROL: that total is a figure").toMatch(/\d/);
    // Today's line (sixth down, frame off) still prints the place: the ruling is the new look's.
    const six = [LEADER, ...["p2", "p3", "p4", "p5"].map((id, i) => row({ id, name: `zz ${id}`, rank: i + 2 })), row({ ...me, rank: 6 })];
    expect(list(six, { youId: "me" })).toMatch(/>You<\/span><span[^>]*>6<\/span>/);
  });

  it("withdrew: the word my row carries, no place, no thru, no total", () => {
    const me = row({ id: "me", name: "zz Me", rank: 0, ranked: false, withdrew: true, thru: 9, toPar: 4 });
    const html = list([LEADER, me], { calm: true, youId: "me" });
    expect(myLine(html)).toEqual(["You", "", "WD", ""]);
    expect(html, "CONTROL: my row in the list carries the same word").toContain("thru 9 · WD");
  });

  it("watching: no line", () => {
    const html = list([LEADER, row({ id: "p2", name: "zz p2", rank: 2 })], { calm: true });
    expect(html, "CONTROL: the list drew").toContain("zz p2");
    expect(myLine(html)).toBeNull();
    expect(html).not.toContain(">You<");
  });

  it("before play, with nobody started: when scores will appear, and no ranking said over a table of dashes", () => {
    const rows = [row({ rank: 0, ranked: false, started: false, thru: 0 }), row({ id: "me", name: "zz Me", rank: 0, ranked: false, started: false, thru: 0 })];
    const html = list(rows, { calm: true, youId: "me", beforePlay: true });
    expect(html).toContain(SCORES_WAIT_WORDS);
    expect(html).not.toContain("Ranked by");
    expect(html, "the first of a field with no scores is dressed as the leader").not.toContain("pb-lead");
    expect(myLine(html)).toEqual(["You", "–", "not started", "–"]);
  });

  it("the leader's row is marked for the sheet, and nobody else's", () => {
    const html = list([LEADER, row({ id: "p2", name: "zz p2", rank: 2 })], { calm: true });
    expect(html.split('class="pb-lead"').length - 1).toBe(1);
    expect(html.indexOf('class="pb-lead"')).toBeLessThan(html.indexOf("zz Ann Doyle"));
  });
});

describe("what was said: a box of one height, and every line one tap away", () => {
  const said = async (calm: boolean) => {
    seed(fake);
    ["zz first said", "zz second said", "zz newest said"].forEach((text, i) => fake.add("Commentary", { id: `c${i}`, eventId: "e", text, source: "organizer", createdAt: new Date(Date.UTC(2026, 11, 12, 9, i)) }));
    return renderToStaticMarkup(<>{await CommentaryFeed({ eventId: "e", organizer: "organizer", calm })}</>);
  };

  it("in the frame the newest line is the box, and all three stand under it, newest first", async () => {
    const html = await said(true);
    expect(html).toMatch(/^<section aria-label="From the organizer" class="pb-said"><details><summary><span>zz newest said<\/span><\/summary>/);
    const under = html.slice(html.indexOf("</summary>"));
    const order = ["From the organizer", "zz newest said", "zz second said", "zz first said"].map((t) => under.indexOf(t));
    expect(order.every((n) => n > -1), `each is there (${order})`).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("off, it is today's box: no class, and the earlier two behind their own line", async () => {
    const html = await said(false);
    expect(html, "CONTROL: it drew").toContain("zz newest said");
    expect(html).not.toMatch(/class="pb[-"]/);
    expect(html).toContain("2 earlier updates");
  });
});

describe("the sheet: its own, scoped, and nothing on it moves under a finger", () => {
  it("every rule starts at the frame's class and the page's, and every colour is a token", () => {
    const rules = PLAYER_BOARD_CSS.split("\n").map((l) => l.trim()).filter((l) => l !== "");
    expect(rules.length, "CONTROL: the sheet has its rules").toBeGreaterThan(20);
    expect(rules.length, "the sheet is kept under 100 lines").toBeLessThan(100);
    for (const rule of rules) expect(rule.startsWith("#player-theme.pf .pb "), rule).toBe(true);
    expect(PLAYER_BOARD_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });

  it("what was said keeps 56 and two lines; my line keeps 64; the score never wraps and keeps its width", () => {
    expect(PLAYER_BOARD_CSS).toMatch(/\.pb-said summary \{[^}]*; height: 56px;/);
    expect(PLAYER_BOARD_CSS).toMatch(/\.pb-said summary > span \{[^}]*-webkit-line-clamp: 2;[^}]*overflow: hidden;/);
    expect(PLAYER_BOARD_CSS).toMatch(/\.pb-me \{ height: 64px;[^}]*overflow: hidden;/);
    expect(PLAYER_BOARD_CSS).toMatch(/> div:first-child > span:last-child \{ flex: none; font-size: 26px !important; white-space: nowrap; \}/);
    expect(PLAYER_BOARD_CSS).toMatch(/li\[data-flip-key\] > div:first-child \{ min-height: 60px;/);
    expect(PLAYER_BOARD_CSS).toMatch(/div\.pb-lead \{ min-height: 68px; \}/);
  });

  it("an open working's cover lies under the working and under the bar and the tabs, so the first tap outside only shuts it", () => {
    const cover = Number(/details\.why\[open\] > summary::before \{ content: ""; position: fixed; inset: 0; z-index: (\d+); \}/.exec(PLAYER_BOARD_CSS)?.[1] ?? Number.NaN);
    const working = Number(/\.why-row > \.why-says \{[^}]*z-index: (\d+);/.exec(readSource("src/app/design-system.css"))?.[1] ?? Number.NaN);
    expect(working, "CONTROL: the working's own height is read").toBeGreaterThan(0);
    expect(cover).toBeLessThan(working);
    expect(cover, "the cover lies over the frame's bar, which stands at 20").toBeLessThan(20);
    expect(cover).toBeGreaterThan(0);
  });

  it("a tie for first: both are dressed as leaders in the frame, and the third is not; today's screen dresses by the first row alone", () => {
    const tied = [LEADER, row({ id: "t2", name: "zz t2", rank: 1, toPar: LEADER.toPar }), row({ id: "t3", name: "zz t3", rank: 3, toPar: 9 })];
    expect(list(tied, { calm: true }).split('class="pb-lead"').length - 1).toBe(2);
    expect(list(tied)).not.toContain("pb-lead");
  });

  it("a new order waits while a working is open: the list is told to hold in the frame, and only there", () => {
    expect(readSource("src/components/PlayerLeaderboard.tsx")).toContain("hold={calm} lead={lead}>");
    const flip = readSource("src/components/FlipList.tsx");
    expect(flip, "my line is not held with the rows").toContain("const now = hold && open ? kept : { lead, children };");
    expect(flip).toContain('el.addEventListener("toggle", onToggle, true);');
    expect(flip).toContain("if (hold && !open && kept.children !== children) setKept({ lead, children });");
  });
});
