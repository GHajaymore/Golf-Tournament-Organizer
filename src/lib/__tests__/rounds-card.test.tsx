import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/** What each action answers, what it was sent, and whether the page was read again. */
const server = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
  sent: [] as [string, ...unknown[]][],
  refreshed: 0,
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()), // a press that fails asks it whether the throw is its own (press-in-words.ts)
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: () => void (server.refreshed += 1) }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/stages",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
function actionModule() {
  return new Proxy(
    {},
    {
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              server.sent.push([key, ...args]);
              const answer = server.answers[key] ?? { ok: true };
              if (answer instanceof Error) throw answer;
              return answer;
            }
          : undefined,
    },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/attendance", actionModule);
vi.mock("@/app/actions/committee-figure", actionModule);
vi.mock("@/app/actions/courses", actionModule);
vi.mock("@/app/actions/cup", actionModule);
vi.mock("@/app/actions/rounds", actionModule);
vi.mock("@/app/actions/teams", actionModule);
vi.mock("@/app/actions/tournament", actionModule);
// `termsFor` sits beside the event's own reader, which holds the database: nothing here asks it anything.
vi.mock("@/lib/db", () => ({ prisma: {} }));
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { CupLineup } from "@/components/CupLineup";
import { MatchTiebreakControl } from "@/components/MatchTiebreakControl";
import { SingleMatchRulePicker } from "@/components/SingleMatchRulePicker";
import { BLOCKED_LINE } from "@/components/room/Dock";
import { RoundsCard, type RoundsCardProps } from "@/components/rounds/RoundsCard";
import type { ScreenKey } from "@/lib/domain/console-merges";
import { roundDrawHref } from "@/lib/domain/round-draw-door";
import { STANDINGS_OVER_WORDS } from "@/lib/domain/standings-over";
import { COMPLETED, MEDAL, ROUNDS_LOCK, round, roundsProps, stagesOf, type Seed } from "./rounds-card-fixture";
import { aPageNextOpened } from "./next-history";
import { act, isShut, pressable } from "./pressable";
import { unnamedControls } from "./unnamed-controls";
import { withoutTags } from "./without-tags";

/**
 * ROUNDS & FORMATS IN THE NEW LOOK (RD-08): the rounds and their conditions of play on one card, one Change each, one line open at a
 * time, each line saved through the action the old screen's control presses. What every line says is `rounds-rows.test.ts`; pressed here
 * without a browser; on a phone and a desk it is `e2e/rounds-card-calm.spec.ts`.
 */

const NBSP = String.fromCharCode(160);
const read = (words: string) => words.split(NBSP).join(" ").replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const html = (seeds?: readonly Seed[], over: Partial<RoundsCardProps> = {}) => read(renderToStaticMarkup(<RoundsCard {...roundsProps(seeds, over)} />));
const words = (markup: string) => markup.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
const lines = (markup: string) => [...markup.matchAll(/data-setup-row="([^"]+)"/g)].map((m) => m[1]);
const count = (markup: string, needle: string) => markup.split(needle).length - 1;
const live = (locks = [ROUNDS_LOCK], isAdmin = true): Partial<RoundsCardProps> => ({ launched: true, lock: { locks, correction: null, isAdmin } });

let card: Awaited<ReturnType<typeof pressable>>;
const open = async (seeds?: readonly Seed[], over: Partial<RoundsCardProps> = {}) => (card = await pressable(<RoundsCard {...roundsProps(seeds, over)} />));
const answered = () => act(async () => {});
/** A control by the name a person or a screen reader has for it, however its words are held on one line. */
const control = (name: string | RegExp) =>
  card.find(String(name), (n) => {
    const said = read(n.getAttribute("aria-label") ?? n.textContent);
    return n.nodeName === "BUTTON" && (typeof name === "string" ? said === name : name.test(said));
  });
const offered = (name: string) => card.box.all().some((n) => read(n.getAttribute("aria-label") ?? "") === name);
const press = (name: string | RegExp) => card.press(control(name));
const pick = (value: string) => card.fire(card.find(`the answer ${value}`, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === value), "onChange");
const input = (type: string) => card.find(`the ${type} box`, (n) => n.nodeName === "INPUT" && n.props.type === type);
const said = () => read(card.text());
const editors = () => card.box.all().filter((n) => String(n.props.className ?? "") === "r-editor").length;
const filled = () => card.box.all().filter((n) => String(n.props.className ?? "") === "c-primary").length;
const names = () => server.sent.map(([action]) => action);

beforeEach(() => {
  server.answers = {};
  server.sent = [];
  server.refreshed = 0;
});
afterEach(() => card?.close());

describe("a standard medal, on arrival", () => {
  it("is the round and four conditions, all standard, with nothing open and one filled button", () => {
    const out = html();
    expect(lines(out)).toEqual(["round-r1", "scoring", "allowance", "ties", "cards"]);
    const shown = words(out);
    for (const part of [
      "Round 1|Stroke play, 18 holes|",
      "Scoring|Net|Standard. Gross is shown beside it.",
      "Allowance|95% of course handicap|The recommended allowance for individual stroke play",
      "Ties|Countback|Standard. Last 9, 6 and 3 holes, then the final hole.",
      "Cards|Signed by marker and player|Then approved by the committee",
      "Conditions of play|All standard",
    ])
      expect(shown).toContain(part);
    expect(out).not.toContain("r-editor");
    expect(count(out, 'class="c-primary"')).toBe(1);
    expect(count(out, 'data-look="card"')).toBe(1);
  });

  it("each condition that can be changed has one Change, and the countback has Details instead", () => {
    const out = html();
    for (const label of ["Round 1", "Scoring", "Allowance", "Cards"]) expect(count(out, `aria-label="Change ${label}"`), label).toBe(1);
    expect(count(out, 'aria-label="Details Ties"')).toBe(1);
    expect(out).not.toContain('aria-label="Change Ties"');
    expect(out, "who signs the cards is set on Event details").toContain('href="/event?open=scores"');
  });

  it("what the old screen said above its rounds is not on it", () => {
    const shown = words(html());
    for (const gone of ["Can players enter scores?", "entered", "Customize this round", "More about Round", "Setting up"]) expect(shown, gone).not.toContain(gone);
  });

  it("everything else is under the one Customize, closed", async () => {
    await open();
    press(/^Customize these rounds/);
    const inside = card.box.all().map((n) => n.getAttribute("data-setup-row")).filter((id) => id !== null);
    expect(inside).toEqual(expect.arrayContaining(["who-scores", "deadlines"]));
    expect(inside, "a knockout's question on a medal").not.toContain("third");
    expect(inside).not.toContain("sign-up");
  });
});

describe("no round yet", () => {
  it("asks what is played, and one press and one Save make a medal", async () => {
    await open([], { confirmedCount: 0 });
    expect(said()).toContain("What is being played?");
    expect(said(), "a heading over no conditions").not.toContain("Conditions of play");
    press("Add Round 1");
    expect(server.sent, "a round was made of nothing").toEqual([]);
    expect(said()).toContain("Choose what is being played.");
    pick("stroke");
    press("Add Round 1");
    await answered();
    expect(server.sent).toEqual([["addStage", "Stroke Play Round", { count: 1, format: "Stroke Play", holes: 18, startDate: undefined, intervalDays: 7, standingsOver: "" }]]);
    expect(said()).toContain("The round is added.");
  });

  it("a round added where its course's card cannot score it says so beside the Saved, and says it is added once (24o-6)", async () => {
    const cannot = "It can't take scores yet: zz links has no course card with par and stroke index. Add the card in the course library on Event details, or choose another course for the round.";
    server.answers.addStage = { id: "zz-new", said: `Round 1 is added. ${cannot}` };
    await open([], { confirmedCount: 0 });
    pick("stroke");
    press("Add Round 1");
    await answered();
    expect(said()).toContain(`The round is added. ${cannot}`);
    expect(said()).not.toContain("Round 1 is added.");
  });
});

describe("matches and cards in one event", () => {
  const singles = round(2, { type: "Round Robin", format: "Match Play" });

  it("a round of matches added to a medal asks how the overall result is decided, as the save does, and sends the answer", async () => {
    await open([round(1)], { asked: "add-round" });
    pick("stroke");
    // CONTROL: a second medal asks nothing.
    expect(said()).not.toContain(STANDINGS_OVER_WORDS.heading);
    pick("match");
    pick("Round Robin");
    expect(said()).toContain(STANDINGS_OVER_WORDS.heading);
    expect(said()).toContain(STANDINGS_OVER_WORDS.matchesAndCards);
    pick("season");
    press("Add Round 2");
    await answered();
    expect(server.sent).toEqual([["addStage", "Round Robin", { count: 1, format: "Match Play", holes: 18, startDate: undefined, intervalDays: 7, standingsOver: "season" }]]);
  });

  it("the Result line's editor says which of them wins, and only there", () => {
    const result = { seasonOnly: false, someClosed: false };
    expect(html([round(1), singles], { result, asked: "result" })).toContain(STANDINGS_OVER_WORDS.matchesAndCards);
    const points = html([round(1, { format: "Stableford" }), round(2, { format: "Stableford" })], { result, asked: "result" });
    expect(points).toContain(STANDINGS_OVER_WORDS.competition.label);
    expect(points).not.toContain(STANDINGS_OVER_WORDS.matchesAndCards);
  });
});

describe("each condition saves itself, through the action the old screen pressed", () => {
  it("100% of the handicap: three presses, and the Rules' own note beside it", async () => {
    await open();
    press("Change Allowance");
    expect(said()).toContain("The Rules allow 100% for a small field.");
    pick("100");
    press("Save allowance");
    await answered();
    // With what the line showed when the change began: the recommendation, stored as 0 (Golf, 22 Dec, piece D 7a and 8).
    expect(server.sent).toEqual([["setStageAllowance", "r1", 100, false, { saw: { allowance: 0 }, by: "chose" }]]);
    expect(said()).toContain("Allowance saved.");
    expect(editors(), "the line stayed open").toBe(0);
  });

  it("Scoring to Gross: three presses", async () => {
    await open();
    press("Change Scoring");
    pick("gross");
    press("Save scoring");
    await answered();
    expect(server.sent).toEqual([["setStageScoringBasis", "r1", "gross", false]]);
  });

  it("a line is shut while its own save is out, so a second choice is never taken and then forgotten; answered, it is taken and sent", async () => {
    let yes = (_: unknown) => {};
    server.answers.setStageScoringBasis = new Promise((r) => (yes = r));
    await open();
    press(/^Change Scoring/);
    pick("gross");
    const boxes = () => card.box.all().filter((n) => n.nodeName === "INPUT" && n.props.type === "radio").map(isShut);
    expect([boxes().length > 1, boxes().some(Boolean)], "CONTROL").toEqual([true, false]);
    press(/^Save/);
    await answered();
    expect(names(), "CONTROL: it is out").toEqual(["setStageScoringBasis"]);
    expect(boxes().every(Boolean), "a choice was open while the save was out").toBe(true);
    yes({ ok: true });
    await answered();
    press(/^Change Scoring/);
    expect(boxes().some(Boolean), "a choice stayed shut after the answer").toBe(false);
  });

  it("the day of the round: only the day is sent", async () => {
    await open();
    press("Change Round 1");
    card.fire(input("date"), "onChange", { target: { value: "2026-12-26" } });
    press("Save Round 1");
    await answered();
    expect(server.sent).toEqual([["saveRound", "r1", { playedOn: "2026-12-26" }, undefined]]);
    expect(said()).toContain("Round 1 saved.");
  });

  it("a figure that is no figure is never sent, and the box says so", async () => {
    await open();
    press("Change Allowance");
    pick("other");
    card.fire(card.find("the percent box", (n) => n.nodeName === "INPUT" && n.props.inputMode === "numeric"), "onChange", { target: { value: "lots" } });
    press("Save allowance");
    await answered();
    expect(server.sent).toEqual([]);
    expect(editors()).toBe(1);
  });

  it("a refusal is said over the press, keeps the choice, and the screen is read again", async () => {
    server.answers.setStageAllowance = { ok: false, error: "Money has been settled on this round." };
    await open();
    press("Change Allowance");
    pick("100");
    press("Save allowance");
    await answered();
    expect(said()).toContain("Money has been settled on this round.");
    expect(editors(), "the line closed over the refusal").toBe(1);
    expect(server.refreshed).toBe(1);
  });

  it("no answer at all says so, and nothing is called saved", async () => {
    server.answers.setStageAllowance = new Error("Failed to fetch");
    await open();
    press("Change Allowance");
    pick("100");
    press("Save allowance");
    await answered();
    expect(said()).not.toContain("Allowance saved.");
    expect(editors()).toBe(1);
  });

  it("the standard is one press back, and the heading counts what was changed", async () => {
    await open([round(1, { share: 100 })]);
    expect(said()).toContain("1 changed");
    expect(said()).toContain("The standard is 95%, the recommended allowance for individual stroke play.");
    press("Use the standard for Allowance");
    await answered();
    // Back to the standard over the 100% the line showed: refused if another screen moved it (ruling 7a), so the 100 travels.
    expect(server.sent).toEqual([["setStageAllowance", "r1", 0, false, { saw: { allowance: 100 }, by: "standard" }]]);
  });

  it("a knockout's draw is one bracket until somebody changes it, and the heading counts it when they have", () => {
    const drawn = (mode: "single" | "split") => html([round(1), round(2, { type: "Bracket Stage", format: "Match Play" })], { arrangement: { mode, secondLabel: "", canChange: true }, asked: "draw" });
    const one = drawn("single");
    expect(words(one)).toContain("One bracket · standard");
    expect(one).toContain("All standard");
    const two = drawn("split");
    expect(two).toContain("1 changed");
    expect(two).not.toContain("All standard");
  });

  it("a cup session's lineup is asked about before a new format clears it", async () => {
    server.answers.saveRound = { ok: false, needsConfirm: true, matches: 4, says: "4 matches have names in them.", confirmLabel: "Change it and clear 4 matches" };
    await open([round(1, { type: "Team Session", format: "Four-Ball", label: "Session 1" })]);
    press("Change Session 1");
    card.fire(card.find("the format box", (n) => n.nodeName === "SELECT" && (n.getAttribute("id") ?? "").endsWith("-format")), "onChange", { target: { value: "Foursomes" } });
    press("Save Session 1");
    await answered();
    expect(said()).toContain("4 matches have names in them.");
    server.answers.saveRound = { ok: true };
    press("Change it and clear 4 matches");
    await answered();
    expect(server.sent).toEqual([["saveRound", "r1", { format: "Foursomes" }, undefined], ["saveRound", "r1", { format: "Foursomes" }, 4]]);
  });
});

describe("one line at a time", () => {
  it("an unsaved choice is never lost to another line, and the one filled button is its Save", async () => {
    await open();
    press("Change Scoring");
    pick("gross");
    press("Change Allowance");
    expect(editors()).toBe(1);
    expect(filled()).toBe(1);
    expect(said()).toContain(BLOCKED_LINE);
    press("Cancel");
    press("Change Allowance");
    expect(said()).toContain("How much of the handicap counts?");
    expect([editors(), filled()]).toEqual([1, 1]);
  });

  it("while nothing is open the one press is the event's next job", async () => {
    await open(undefined, { dock: { line: { lead: "Next:", says: "Round 1 has no day." }, press: { label: "Set the day", row: "round-r1" } } });
    expect(filled()).toBe(1);
    press("Set the day");
    expect(editors()).toBe(1);
    expect(said()).toContain("What is Round 1, and when?");
  });

  it("a job whose line cannot be opened is said, and no press is offered for it", () => {
    const dock: RoundsCardProps["dock"] = { line: { lead: "Next:", says: "make the cut." }, press: { label: "Go to the cut", row: "cut" } };
    expect(words(html([round(1), round(2)], { ...live(), dock }))).not.toContain("Go to the cut");
    // CONTROL: before publishing the line opens, and the press is there.
    expect(words(html([round(1), round(2)], { dock }))).toContain("Go to the cut");
  });

  it("every editor of the card names its controls", () => {
    const rr = { type: "Round Robin", format: "Match Play" };
    const teams: RoundsCardProps["cup"] = { teams: [{ id: "a", name: "Oaks" }, { id: "b", name: "Pines" }], pointsToWin: 0, holder: "" };
    const asked: [string, readonly Seed[], Partial<RoundsCardProps>][] = [
      ["round-r1", [round(1, { holes: 9, nine: "front" })], {}],
      ["scoring", [round(1), round(2)], {}],
      ["allowance", [round(1, { share: 80 })], {}],
      ["cut", [round(1), round(2, { cut: { cutEnabled: true } })], { flightCount: 2 }],
      ["carry", [round(1, rr), round(2, rr)], {}],
      ["result", [round(1, { format: "Stableford" })], { result: { seasonOnly: false, someClosed: false } }],
      ["to-win", [round(1, { type: "Team Session", format: "Four-Ball" })], { cup: teams }],
      ["draw", [round(1), round(2, { type: "Bracket Stage", format: "Match Play" })], { arrangement: { mode: "split", secondLabel: "", canChange: true } }],
      ["add-round", [round(1)], {}],
      ["every", [1, 2, 3, 4, 5].map((n) => round(n)), {}],
    ];
    for (const [row, seeds, over] of asked) {
      const out = html(seeds, { ...over, asked: row });
      expect(count(out, 'class="r-editor"'), `${row} did not open`).toBe(1);
      expect(unnamedControls(out), row).toEqual([]);
    }
  });
});

describe("two questions in one editor", () => {
  const heads = (seeds: readonly Seed[], row: string) => [...html(seeds, { asked: row }).matchAll(/class="cr-label">([^<]+)</g)].map((m) => m[1]);
  const inOrder = (out: string, parts: readonly string[]) => parts.map((p) => out.indexOf(p));

  it("each list of answers has its own heading on the screen, over it", () => {
    for (const [row, then] of [["scoring", "The score that wins"], ["allowance", "The allowance"]] as const) {
      const two = [round(1), round(2)];
      expect(heads(two, row).slice(0, 2), row).toEqual(["Which rounds?", then]);
      const out = html(two, { asked: row });
      const at = inOrder(out, ['class="cr-label">Which rounds?<', `name="which-${row}"`, `class="cr-label">${then}<`]);
      expect(at, row).toEqual([...at].sort((a, b) => a - b));
      expect(at, row).not.toContain(-1);
      // One round: there is nothing to choose between, so neither heading is drawn.
      expect(heads([round(1)], row), row).toEqual([]);
    }
  });

  it("the cut asks which round it is for, then who goes through, and only where there is more than one", () => {
    const three = [round(1), round(2, { cut: { cutEnabled: true } }), round(3)];
    expect(heads(three, "cut").slice(0, 2)).toEqual(["Which round is it for?", "Who goes through"]);
    expect(heads([round(1), round(2, { cut: { cutEnabled: true } })], "cut")).not.toContain("Which round is it for?");
  });

  it("carried points ask the same way", () => {
    const rr = { type: "Round Robin", format: "Match Play" };
    const asked = heads([round(1, rr), round(2, rr), round(3, rr)], "carry");
    expect(asked[0]).toBe("Into which round?");
    expect(asked[1]).toMatch(/^Do points carry into Round [23]\?$/);
    expect(heads([round(1, rr), round(2, rr)], "carry")).toEqual([]);
  });
});

describe("a round with scores", () => {
  const played = [round(1, { cards: 24 })];

  it("is a correction: what it does is said first, the press names the cards, and only that writes", async () => {
    await open(played, live());
    expect(offered("Change Allowance"), "Change was offered over scores").toBe(false);
    press("Correct Allowance");
    pick("100");
    expect(said()).toContain("Every net score in Round 1 (24 cards) is worked out again.");
    await answered();
    expect(server.sent, "written before it was confirmed").toEqual([]);
    press("Change it for 24 cards");
    await answered();
    expect(server.sent).toEqual([["setStageAllowance", "r1", 100, true, { saw: { allowance: 0 }, by: "chose" }]]);
  });

  // The open one is the CONTROL: it has no tick on Score entry, so it is sent to the Bracket only.
  it.each([
    [true, [["Go to the Bracket", "/bracket"], ["Go to Score entry", "/entry?round=r1"]]],
    [false, [["Go to the Bracket", "/bracket"]]],
  ])("a knockout with scores, closed %s, names the ways in: its Bracket, and Score entry where a closed one's tick is", async (closed, ways) => {
    await open([round(1, { type: "Bracket Stage", format: "Match Play", cards: 4, closed })], live());
    press("Change Round 1");
    const links = card.box.all().filter((n) => n.nodeName === "A" && String(n.props.className ?? "") === "r-press");
    expect(links.map((n) => [read(n.textContent), String(n.props.href)]).filter(([says]) => says.startsWith("Go to"))).toEqual(ways);
  });

  it("is never put right by an assistant: no press that would be refused", () => {
    const out = html(played, live([ROUNDS_LOCK], false));
    expect(out).not.toMatch(/aria-label="(Change|Correct) (Scoring|Allowance|Cards)"/);
    // CONTROL: before any score an assistant does set them.
    expect(html(undefined, live([ROUNDS_LOCK], false))).toContain('aria-label="Change Allowance"');
  });

  it("leaves the round with scores alone when every other round is changed", async () => {
    await open([round(1, { cards: 24 }), round(2), round(3)], live());
    press("Change Allowance");
    expect(said()).toContain("Round 1 stays at 95%. It has scores.");
    pick("100");
    press("Save allowance");
    await answered();
    expect(server.sent).toEqual([
      ["setStageAllowance", "r2", 100, false, { saw: { allowance: 0 }, by: "chose" }],
      ["setStageAllowance", "r3", 100, false, { saw: { allowance: 0 }, by: "chose" }],
    ]);
  });

  it("a change that stops half way says which rounds were changed", async () => {
    let n = 0;
    Object.defineProperty(server.answers, "setStageAllowance", { configurable: true, get: () => ((n += 1) === 1 ? { ok: true } : { ok: false, error: "Not this one." }) });
    await open([round(1), round(2)]);
    press("Change Allowance");
    pick("100");
    press("Save allowance");
    await answered();
    expect(said()).toContain("Round 2: Not this one. Round 1 was changed.");
  });
});

describe("what the old cards said and this card says too (the frame's correction pass, 28 Dec 2026)", () => {
  // Row 5. Holds the `data-rounds-locked` line of `RoundsCard`: without it a live one-round medal says nothing of the lock.
  it("a live event says why it is locked once, under the title and above the first round; before publishing it says nothing", () => {
    const out = html(undefined, live());
    expect(count(out, "Locked because the tournament is live.")).toBe(1);
    expect(out.indexOf("data-rounds-locked")).toBeGreaterThan(0);
    expect(out.indexOf("data-rounds-locked"), "it is under the first round").toBeLessThan(out.indexOf('data-setup-row="round-r1"'));
    expect(count(html([round(1), round(2)], live()), "Locked because the tournament is live."), "said again by the note of a fixed line").toBe(1);
    expect(html()).not.toContain("data-rounds-locked");
    expect(html(undefined, live([COMPLETED])), "a completed event says its reason in its one note").not.toContain("data-rounds-locked");
  });

  // Row 3. Holds the shut `Holes` and `HolesDoor` of `RoundEditor`: without them the line gives the format's reason only.
  it("a round with scores says why its length is fixed, under the Holes choice it shuts, with Score entry as the way there", () => {
    const seeds = [round(1), round(2, { cards: 2 })];
    const why = "Round 2 has scores; at another length its cards would mean something else. Clear its scores on Score entry first.";
    const stages = stagesOf(seeds).map((s) => (s.id === "r2" && s.doors ? { ...s, doors: { ...s.doors, holes: why } } : s));
    const out = html(seeds, { stages, asked: "round-r2" });
    const from = out.indexOf("data-round-settings-text");
    const door = out.indexOf("data-holes-door");
    expect(from, "the round's line is not open").toBeGreaterThan(0);
    expect(door, "the reason is not under the choice").toBeGreaterThan(from);
    const holes = out.slice(from, door).match(/<input[^>]*type="radio"[^>]*>/g) ?? [];
    expect(holes, "the Holes choice is not drawn over its reason").toHaveLength(2);
    for (const option of holes) expect(option, "a length is offered that would be refused").toContain('disabled=""');
    expect(holes.filter((o) => o.includes('checked=""')).map((o) => /value="(\d+)"/.exec(o)?.[1]), "it does not read the round's own length").toEqual(["18"]);
    const said = out.slice(out.indexOf(">", door) + 1, out.indexOf("</p>", door));
    expect(withoutTags(said), "the rounds rule's own sentence, whole").toBe(why);
    expect(out.slice(out.lastIndexOf("<p", door), door), "a reason is said politely: it is not a refusal").toContain('role="status"');
    expect(said).toMatch(/<a[^>]*href="\/entry\?round=r2"[^>]*>Score entry<\/a>/);
    // CONTROL: a round with no scores has its Holes to choose, and no reason.
    const unplayed = html(seeds, { asked: "round-r1" });
    expect(unplayed).not.toContain("data-holes-door");
    const offered = unplayed.match(/<input[^>]*type="radio"[^>]*value="(?:18|9)"[^>]*>/g) ?? [];
    expect(offered, "CONTROL: the unplayed round's Holes are not drawn").toHaveLength(2);
    for (const option of offered) expect(option).not.toContain("disabled");
  });

  // Row 6. Holds `{ entered: confirmedCount, flights: flightCount }` handed to `cutFace`. Twenty-four entered, two flights of
  // twelve, the top two of each: 2 + 2 = 4.
  it("the cut's line says how many of those entered go through", () => {
    const cut = [round(1), round(2, { cut: { cutEnabled: true, cutCount: 2, cutScope: "perFlight" } })];
    const line = (over: Partial<RoundsCardProps>) => {
      const out = html(cut, over);
      return words(out.slice(out.indexOf('data-setup-row="cut"'), out.indexOf("data-setup-row=", out.indexOf('data-setup-row="cut"') + 10)));
    };
    expect(line({ flightCount: 2 })).toContain("Top 2 in each flight and ties play Round 2");
    expect(line({ flightCount: 2 })).toContain("4 of the 24 entered");
    expect(line({ flightCount: 2, confirmedCount: 0 }), "a count of nobody").not.toContain("entered");
  });

  // Row 4. Holds the effect of `RoundsCard` that takes the words off the address: without it a reload says the answer again.
  it("the season-dates answer is said once: its words come off the address as soon as it is drawn, and the rest of the address stays", async () => {
    const arrive = async (address: string, over: Partial<RoundsCardProps> = {}) => {
      const page = aPageNextOpened(address);
      card = await pressable(page.draw(<RoundsCard {...roundsProps([round(1), round(2)], over)} />));
      return page;
    };
    try {
      const page = await arrive("/stages?stepper=1&dated=2&first=2026-12-19&build=1#dates", { dated: "2 rounds dated, the first on Dec 19. Players now see them on their calendar." });
      expect(card.text(), "the answer is not on the card").toContain("2 rounds dated, the first on Dec 19.");
      const clean = "/stages?stepper=1&build=1#dates";
      // The next save on the page does not put the words back, and Back from another room draws this page and not only its address.
      expect(await page.after()).toEqual({ address: clean, afterARefresh: clean, backDrawsIt: true });
      expect(page.written).toEqual([clean]);
      card.close();
      // CONTROL: with no answer to say, the address is left alone.
      const plain = await arrive("/stages?round=r1");
      expect([(await plain.after()).address, plain.written]).toEqual(["/stages?round=r1", []]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("what is fixed", () => {
  it("a published medal has nothing fixed at all", () => {
    const out = html(undefined, live());
    expect(count(out, 'data-row-state="locked"')).toBe(0);
    expect(out).toContain('aria-label="Change Allowance"');
  });

  it("publishing fixes the cut: the line says Fixed, and the card says why once, with the way out", () => {
    const out = html([round(1), round(2)], live());
    expect(out).toMatch(/data-setup-row="cut" data-row-state="locked"/);
    expect(out).not.toContain('aria-label="Change Cut"');
    expect(count(out, "It was fixed when you published, and a correction is kept on the record.")).toBe(1);
    // CONTROL: before publishing it is open.
    expect(html([round(1), round(2)])).toContain('aria-label="Change Cut"');
  });

  it("a completed event: every line fixed for one reason, no round to add, and the method still reads", () => {
    const out = html(undefined, live([COMPLETED]));
    expect(count(out, "Locked because the tournament is completed.")).toBe(1);
    expect(out).not.toMatch(/aria-label="(Change|Correct) /);
    expect(out).not.toContain("Add a round");
    expect(out).toContain('aria-label="Details Ties"');
  });
});

describe("an address that names a round or a setting opens its line", () => {
  const ten = Array.from({ length: 10 }, (_, i) => round(i + 1, { day: "2026-12-19" }));

  it("the line, with the question over it", () => {
    for (const row of ["scoring", "allowance", "ties", "cut", "round-r2"]) expect(html([round(1), round(2)], { asked: row }), row).toMatch(new RegExp(`class="r-line is-open[^"]*" data-setup-row="${row}"`));
  });

  it("a week that is folded away is drawn and open", () => {
    expect(lines(html(ten)).filter((id) => id.startsWith("round-"))).toEqual(["round-r1"]);
    expect(html(ten, { asked: "round-r7" })).toMatch(/class="r-line is-open" data-setup-row="round-r7"/);
  });

  it("all of them are one press away, and 'every round' is one line", async () => {
    await open(ten);
    press("Show all 10 rounds");
    expect(card.box.all().filter((n) => (n.getAttribute("data-setup-row") ?? "").startsWith("round-"))).toHaveLength(10);
    press("Change Every round");
    pick("9");
    press("Save every round");
    await answered();
    expect(names()).toEqual(ten.map(() => "setStageHoles"));
  });

  it("'every round' says the nine each round took, by its name", async () => {
    server.answers.setStageHoles = { ok: true, said: "This round is now the back nine, as its Skins game is.", nine: "back" };
    await open(ten, { asked: "every" });
    pick("9");
    press("Save every round");
    await answered();
    expect(said()).toContain("Every round not yet played is saved. Round 1: This round is now the back nine, as its Skins game is. Round 2: This round is now the back nine");
  });

  it("and says once what is true of every round it changed", async () => {
    const over18 = "Skins is now played over all 18 holes.";
    server.answers.setStageHoles = { ok: true, said: over18 };
    await open(ten.map((r) => ({ ...r, holes: 9, nine: "front" })), { asked: "every" });
    pick("18");
    press("Save every round");
    await answered();
    expect(said()).toContain(`Every round not yet played is saved. ${over18}`);
    expect(said(), "the same sentence for each of ten rounds").not.toContain(`${over18} ${over18}`);
  });

  it("a line that is fixed, or is not there, opens nothing", () => {
    for (const asked of ["cut", "carry", "round-gone", "nonsense"]) expect(html([round(1), round(2)], { ...live(), asked }), asked).not.toContain("r-editor");
  });
});

describe("a control that moves to another room is on exactly one of them", () => {
  const price = { playerId: "p1", name: "Ann Example", member: 12, memberExact: 12, parStrokes: 0, override: 14, editable: true };
  const two = [round(1), round(2)];
  const stages = () => stagesOf(two).map((s) => (s.id === "r2" ? { ...s, handicaps: [price] as never } : s));

  it("the draw: its press here until Tee times & draw is shown, then the way there", () => {
    const here = html(two, { ...live(), asked: "next-draw" });
    expect(count(here, "Give out Round 2's cards")).toBe(1);
    const there = html(two, { ...live(), asked: "deadlines", teeTimesHere: false, drawHref: { r2: "/foursomes?round=r2" } });
    expect(there).toContain('href="/foursomes?round=r2"');
    expect(there).not.toContain("Give out Round 2");
  });

  it("the dock's press opens the draw, unfolded, with the round still to be drawn first", async () => {
    const three = [round(1, { cards: 4, closed: true }), round(2), round(3)];
    const drawnOne = stagesOf(three).map((s) => (s.id === "r2" ? { ...s, matchCount: 4 } : s));
    await open(three, { ...live(), stages: drawnOne, dock: { line: { lead: "Next:", says: "The next round is not drawn yet" }, press: { label: "Generate Round 3 pairings", row: "next-draw" } } });
    press("Generate Round 3 pairings");
    await answered();
    expect(said()).toContain("Draw the next round");
    expect(control("Add a round"), "the form that adds a round is open").toBeTruthy();
    const draws = card.box.all().filter((n) => n.nodeName === "BUTTON" && /Give out|Redraw|Draw Round/.test(n.textContent));
    expect(draws.map((n) => read(n.textContent))[0]).toContain("Round 3");
    expect(read(card.box.ownerDocument.activeElement?.textContent ?? ""), "the keyboard is not on it").toBe(read(draws[0].textContent));
  });

  it("a round's handicaps: the control here until Tee times & draw is shown, then the way there", () => {
    const here = html(two, { ...live(), stages: stages(), asked: "handicaps" });
    expect(here).toContain("Handicaps for this round");
    const there = html(two, { ...live(), stages: stages(), asked: "deadlines", teeTimesHere: false });
    expect(there).toMatch(/data-setup-row="handicaps"/);
    expect(there).not.toContain("Handicaps for this round");
  });

  it("the play-off for third: only for a round the page hands over", () => {
    const knockout = [round(1), round(2, { type: "Bracket Stage", format: "Match Play" })];
    const on = { r2: { on: false, problem: "", aName: "", bName: "", made: false } };
    expect(roundDrawHref({ id: "r2", type: "Bracket Stage", format: "Match Play" }, "knockout", "admin", new Set<ScreenKey>(["rounds"]))).toBe("/stages");
    expect(count(html(knockout, { thirdPlaces: on, asked: "third" }), "Play-off for third place")).toBe(1);
    expect(html(knockout, { asked: "deadlines" })).not.toContain('data-setup-row="third"');
  });

  it("the cup's points to win and holder: the line here, or the tile on the Team cup", () => {
    const teams: [{ id: string; name: string }, { id: string; name: string }] = [{ id: "a", name: "Oaks" }, { id: "b", name: "Pines" }];
    const session = [round(1, { type: "Team Session", format: "Four-Ball", label: "Session 1" })];
    const here = html(session, { cup: { teams, pointsToWin: 14.5, holder: "a" }, asked: "to-win", unit: "Session" });
    expect(here).toContain('value="14.5"');
    expect(lines(html(session, { cup: null }))).not.toContain("to-win");
    const lineup = (settingsHere: boolean) =>
      renderToStaticMarkup(<CupLineup teams={teams.map((t) => ({ ...t, players: [] })) as never} sessions={[]} pointsToWin={14.5} holder="a" locked={false} lockWhy={null} dayLock={null} settingsHere={settingsHere} />);
    expect(count(lineup(true), 'id="cup-target"')).toBe(1);
    expect(count(lineup(false), 'id="cup-target"')).toBe(0);
    expect(lineup(false)).toContain("data-cup-settings-moved");
  });
});

describe("the explanations that left the face are behind an ⓘ on the new screen only", () => {
  const tie = (redesign?: boolean) => renderToStaticMarkup(<MatchTiebreakControl selected={[]} holes={18} locked={false} redesign={redesign} />);
  const sentence = "Tried in order, stopping at the first step that separates them.";

  it("today's screen draws the sentence on the face", () => {
    expect(tie()).toContain(sentence);
    expect(tie(false)).toContain(sentence);
  });

  it("the new screen draws an ⓘ that names it, and the sentence is read by opening it", () => {
    expect(tie(true)).not.toContain(sentence);
    expect(tie(true)).toContain("More about if a match finishes all square");
  });

  it("the single match's rule explains itself the same way", () => {
    const picker = (redesign?: boolean) =>
      renderToStaticMarkup(
        <SingleMatchRulePicker stageId="r1" rule={null} ruleLabel="" problem="" aName="" bName="" matchId={null} drawn={null} rounds={[]} players={[]} locked={false} redesign={redesign} />,
      );
    expect(picker()).toContain("One match, and the two players are worked out");
    expect(picker(true)).not.toContain("One match, and the two players are worked out");
    expect(picker(true)).toContain("More about who plays this match");
  });
});

// The fixture's own medal is what the first tests read: a change to it is a change to them.
it("the fixture's medal is a plain one", () => {
  expect([MEDAL.type, MEDAL.format, MEDAL.basis, MEDAL.share, MEDAL.holes]).toEqual(["Stroke Play Round", "Stroke Play", "net", 0, 18]);
});
