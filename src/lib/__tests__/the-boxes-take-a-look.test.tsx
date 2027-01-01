import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import { WIPE_ON_CLOSE } from "@/lib/domain/close-terms";
import { ACT_WORDS } from "@/lib/domain/event-next";
import { LAUNCH_LIST_HEADINGS, type LaunchLists } from "@/lib/domain/launch-lists";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import { publishLines, type PublishLine, type PublishLineFacts, type PublishStopped } from "@/lib/domain/publish-lines";
import { publishToPlayers, type PublishRound } from "@/lib/domain/publish-to-players";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

vi.mock("@/app/actions/tournament", () => ({ publishToPlayers: async () => ({ ok: true }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

/** What the Tee times screen under the box holds: nothing, unless a row says so. (Drawn on the server the real store always answers nothing.) */
const onScreen = vi.hoisted(() => ({ draw: null as null | { stageId: string; replaces: boolean; save: () => Promise<{ ok: boolean }> }, unsaved: null as string | null }));
vi.mock("@/components/next/publish-draw", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/next/publish-draw")>()),
  useDrawOnScreen: () => onScreen.draw,
  useUnsavedDraw: () => onScreen.unsaved,
}));

const { LaunchConfirm } = await import("@/components/launch/LaunchConfirm");
const { FinalConfirm, FINAL_SAYS, REOPEN_SAYS } = await import("@/components/launch/FinalConfirm");
const { PublishBoxLook, FinalBoxLook } = await import("@/components/launch/BoxLook");
const { BOX_STOPS, boxKey } = await import("@/components/launch/useBoxKeyboard");
const { BOX_CSS } = await import("@/components/launch/box-sheet");

/**
 * THE PUBLISH BOX AND THE BOXES THAT MAKE THE RESULTS FINAL, IN TWO LOOKS (K7 piece H3, 27 Dec 2026).
 *
 * The guarantee, in three parts:
 *   1. NO LOOK HANDED IN IS TODAY'S BOX, to the word and the button: every screen today hands none, so nobody's box changes.
 *   2. THE LOOK HANDED IN DRAWS THE SAME FACTS: the same role and name, the same lists under the same headings, the same sentences,
 *      and the one changed word, "Not yet", where today's says "Cancel".
 *   3. NOTHING IS SENT THE NEW LOOK UNTIL IT IS OPENED: no file imports `BoxLook` or its sheet at the top; it is loaded when pressed.
 *
 * Every name is invented.
 */

const NAME = "zz Box Winter Medal";
const SUMMARY = { eventId: "zz-box-event", name: NAME, dates: "Sat 16 Jan", course: "zz Heathfold Old", overall: "Stroke play", players: 38, flights: 0, rounds: 1 };
const WARNING = { says: "Round 1 has no tee sheet.", fix: "Make it on Tee times & draw", href: "/tee-sheet", screen: "Tee times & draw", afterLaunch: "open" as const };
const LISTS: LaunchLists = {
  fixed: [{ scope: "details", label: "Details", says: "" }],
  players: [{ key: "teeTimes", text: "All 38 players are sent their tee time." }],
  open: { rows: [WARNING], alsoOpen: [] },
};
const OPEN = { warnings: [WARNING], stepsOpen: 1, steps: 6 };
const LINES: PublishLine[] = [
  { key: "players", label: "Players", value: "38 confirmed", change: { says: "Change", href: "/players" }, lit: false },
  { key: "ties", label: "Ties", value: "Countback", change: null, lit: false },
];
/** The look as a screen hands it in: the box, its lines, and whether Publish is refused. */
const lookOf = (lines: readonly PublishLine[] = LINES, stopped: PublishStopped | null = null) => ({ Box: PublishBoxLook, lines, stopped });

const clean = (html: string) => html.replace(/<!-- -->/g, "");
/** The box without the sheet it sends beside itself: a class named in a rule is not a class drawn. */
const drawn = (html: string) => clean(html).replace(/<style>[\s\S]*?<\/style>/g, "");
const presses = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim());
const count = (html: string, part: string) => html.split(part).length - 1;
/** What a screen reader is told an element says: its text, tags taken out. */
const saidBy = (html: string, id: string) => (html.match(new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</(?:h2|div)>`))?.[1] ?? "").replace(/<[^>]+>/g, "");

const publishBox = (over: Partial<ComponentProps<typeof LaunchConfirm>> = {}) =>
  renderToStaticMarkup(<LaunchConfirm summary={SUMMARY} launchOpen={OPEN} lists={LISTS} onClose={() => {}} {...over} />);

describe("the Publish box with no look handed in is today's", () => {
  const html = clean(publishBox());
  it("is the old dialog: its class, its name, Cancel and then the act", () => {
    expect(html).toContain('class="dialog-backdrop"');
    expect(html).toContain('class="dialog"');
    expect(saidBy(html, "launch-dialog-title")).toBe(`Publish “${NAME}” to players?`);
    expect(presses(html)).toEqual(["Cancel", LAUNCH_WORDS.act]);
  });
  it("wears nothing of the new look and sends no sheet", () => {
    expect(html).not.toContain("data-look");
    expect(html).not.toContain("<style");
    expect(html).not.toContain("bx-");
    expect(html).not.toContain("Not yet");
  });
  it("keeps its six summary rows, the players' count among them", () => {
    for (const row of ["Dates", "Course", "Overall result", "Registered players", "Flights", "Rounds"]) expect(html, row).toContain(`<span class="text-muted">${row}</span>`);
    expect(html).toContain('<span class="text-muted">Registered players</span><span style="font-weight:500">38</span>');
  });
});

describe("the Publish box in the look handed in", () => {
  const sent = clean(publishBox({ look: lookOf() }));
  const html = drawn(sent);
  it("is one dialog, modal, named as today's is, and wears the card's look once", () => {
    expect(count(html, 'role="dialog"')).toBe(1);
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="launch-dialog-title"');
    expect(saidBy(html, "launch-dialog-title")).toBe(`Publish “${NAME}” to players?`);
    expect(count(html, 'data-look="card"')).toBe(1);
    expect(html).not.toContain('class="dialog"');
  });
  it("sends its own sheet beside itself, once, and every rule of it is the look's", () => {
    expect(count(sent, "<style>")).toBe(1);
    expect(sent).toContain('[data-look="card"] .bx-box');
  });
  it("the band is the day and the course over the event's name", () => {
    expect(html).toContain('<p class="bx-kicker">Sat 16 Jan · zz Heathfold Old</p>');
  });
  it("the quiet press is Not yet, then the act, last", () => {
    expect(presses(html)).toEqual(["Not yet", LAUNCH_WORDS.act]);
    expect(html).not.toContain("Cancel");
  });
  it("draws each line handed in, and Change only where the line has one", () => {
    expect(html).toContain("<dt>Players</dt><dd>38 confirmed</dd>");
    expect(html).toContain("<dt>Ties</dt><dd>Countback</dd>");
    expect(count(html, 'class="bx-change"')).toBe(1);
    expect(html).toMatch(/<a [^>]*href="\/players"[^>]*>Change<span class="sr-only"> Players<\/span><\/a>/);
  });
  it("a line's group holds a term and its answers and nothing else: Change is in an answer of its own (S6)", () => {
    const groups = [...html.matchAll(/<div class="bx-line[^"]*"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => m[1]);
    expect(groups.length, "CONTROL: the lines were read").toBe(LINES.length);
    for (const g of groups) expect(g.replace(/<dt>[\s\S]*?<\/dt>|<dd>[\s\S]*?<\/dd>/g, ""), g).toBe("");
    expect(html).toMatch(/<dd>38 confirmed<\/dd><dd><a class="bx-change"/);
  });
  it("a link inside a list or the keep offer is a 48 press, as Change and the buttons are (S4)", () => {
    const rule = (sel: string) => BOX_CSS.slice(BOX_CSS.indexOf(`${sel} {`), BOX_CSS.indexOf("}", BOX_CSS.indexOf(`${sel} {`)));
    for (const sel of ['[data-look="card"] .bx-part a', '[data-look="card"] .bx-change']) {
      expect(rule(sel), sel).toContain("min-height: 48px");
      expect(rule(sel), sel).toContain("display: inline-flex");
    }
    // The keep offer is a part too, so its link is under the same rule.
    expect(readSource("src/components/launch/BoxLook.tsx")).toContain('<p className="bx-first bx-part">');
  });
  it("says the three lists under today's headings, and today's sentence", () => {
    for (const k of ["fixed", "players", "open"] as const) {
      expect(html, k).toContain(`data-launch-list="${k}"`);
      expect(html, k).toContain(`aria-label="${LAUNCH_LIST_HEADINGS[k]}"`);
    }
    expect(html).toContain("All 38 players are sent their tee time.");
    expect(html).toContain("Publishing opens scoring and fixes the set-up. After that, one part at a time changes with a committee correction.");
    expect(html).toContain("1 of 6 setup steps still open — you can publish without it.");
    expect(html).toContain("Round 1 has no tee sheet.");
    expect(html).toMatch(/<a [^>]*href="\/tee-sheet"[^>]*>Make it on Tee times &amp; draw<\/a> — you can still do this after publishing\./);
  });
  it("nothing open, nothing said about it; the card's box (no lists) says what players see and what is open", () => {
    const none = drawn(publishBox({ look: lookOf(), lists: { ...LISTS, open: null }, launchOpen: { warnings: [], stepsOpen: 0, steps: 6 } }));
    expect(none).not.toContain('data-launch-list="open"');
    const card = drawn(publishBox({ look: lookOf(), lists: null, players: LISTS.players }));
    expect(card).toContain('data-launch-list="players"');
    expect(card).toContain('data-launch-list="open"');
    expect(card).not.toContain('data-launch-list="fixed"');
  });
  it("a look cannot arrive without its lines: they are one hand-in, and the box takes no lines beside it (M4)", () => {
    const src = readSource("src/components/launch/LaunchConfirm.tsx");
    // The look's type holds both, each required.
    expect(src.replace(/\s+/g, " ")).toContain("export interface PublishLook extends PublishLines { Box: ComponentType<PublishBoxParts>; }");
    // ...and the rule's answer it extends holds the lines and the refusal, neither optional.
    const rule = readSource("src/lib/domain/publish-lines.ts").replace(/\s+/g, " ");
    expect(rule).toContain("export interface PublishLines { lines: readonly PublishLine[]; stopped: PublishStopped | null; }");
    // The box takes the rule's TYPE and never the rule: nothing of it is sent to a browser.
    expect(src).toContain('import type { PublishLine, PublishLines, PublishStopped } from "@/lib/domain/publish-lines";');
    expect(src).not.toMatch(/^import \{[^}]*\} from "@\/lib\/domain\/publish-lines";/m);
    expect(src).toContain("look?: PublishLook | null;");
    // The box's own props name no lines, and nothing stands in for lines that were not handed in.
    const props = src.slice(src.indexOf("export function LaunchConfirm({"), src.indexOf("const [launchRefused, setLaunchRefused]"));
    expect(props.length, "CONTROL: the box's props were read").toBeGreaterThan(400);
    expect(props).not.toMatch(/\blines\b\??[:=]/);
    expect(src).not.toMatch(/NO_LINES|lines = \[\]|lines \?\? /);
    expect(src).toContain("const { Box, lines, stopped } = look;");
  });
  it("the look says how many players in its lines, where today's box says it in its rows: the figure is never dropped", () => {
    expect(html).toContain("<dt>Players</dt><dd>38 confirmed</dd>");
    expect(html).not.toContain("Registered players");
  });
});

/* ------------------------------------------------------------------ the six lines, and the refused state (K7, the next piece) */

const ROOMS = [
  { key: "setup-details", href: "/event" },
  { key: "setup-rounds", href: "/stages" },
  { key: "setup-entries", href: "/registration" },
  { key: "setup-draw", href: "/foursomes" },
];
const TEES_SAYS = "Choose the tees first. Handicaps are worked from the tees played.";
const FACTS: PublishLineFacts = {
  stops: ROOMS,
  confirmed: SUMMARY.players,
  times: {
    round: "Round 1",
    groups: [
      { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ["zz-p1"] },
      { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: ["zz-p2"] },
    ],
    held: null,
  },
  round: { id: "zz-r1", says: "Stroke play, 18 holes" },
  tees: "White",
  allowance: "95% of course handicap",
  ties: "Countback",
  teesOwed: null,
  launch: { enabled: true, refusal: null, wayOut: null },
};
const boxOf = (facts: PublishLineFacts) => drawn(publishBox({ look: { Box: PublishBoxLook, ...publishLines(facts) } }));
const lineRows = (html: string) => [...html.matchAll(/<div class="bx-line[^"]*"[^>]*><dt>([\s\S]*?)<\/dt><dd>([\s\S]*?)<\/dd>/g)].map((m) => [m[1].replace(/<[^>]+>/g, "").trim(), m[2]]);

describe("the Publish box draws the rule's six lines (the design's check 6)", () => {
  const html = boxOf(FACTS);

  it("six lines, in order, and the players' figure is the event's confirmed count", () => {
    expect(lineRows(html)).toEqual([
      ["Players", `${SUMMARY.players} confirmed`],
      ["Times", "Round 1, from 8:00 AM, every 10 minutes"],
      ["Round", "Stroke play, 18 holes"],
      ["Tees", "White"],
      ["Allowance", "95% of course handicap"],
      ["Ties", "Countback"],
    ]);
  });

  it("Change on five of them, each named for a reader by its line; none on Ties", () => {
    expect(count(html, 'class="bx-change"')).toBe(5);
    for (const [label, href] of [["Players", "/registration"], ["Times", "/foursomes"], ["Round", "/stages?round=zz-r1"], ["Tees", "/event?open=tees"], ["Allowance", "/stages?open=allowance"]]) {
      const door = href.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      expect(html, label).toMatch(new RegExp(`<a [^>]*href="${door}"[^>]*>Change<span class="sr-only"> ${label}</span></a>`));
    }
  });

  it("Publish is on one button only, last, and nothing is lit or stopped", () => {
    expect(presses(html)).toEqual(["Not yet", LAUNCH_WORDS.act]);
    expect(count(html, LAUNCH_WORDS.act)).toBe(1);
    expect(html).not.toContain("bx-lit");
    expect(html).not.toContain("data-box-stopped");
    expect(html).not.toContain("data-box-way-out");
    expect(html).not.toContain("Needs you");
  });
});

describe("the Publish box, refused: the line at fault, the machine's sentence, and its way out in place of Publish", () => {
  const WAY_OUT = { says: "Choose tees on Event details", href: "/event#default-tee" };
  const refused: PublishLineFacts = {
    ...FACTS,
    tees: "Not chosen yet",
    teesOwed: { rounds: [{ id: "zz-r1", label: "Round 1" }], on: "event" },
    launch: { enabled: false, refusal: TEES_SAYS, wayOut: WAY_OUT },
  };
  const html = boxOf(refused);

  it("the Tees line is lit, says Needs you in words, and is the only one", () => {
    expect(count(html, "bx-lit")).toBe(1);
    expect(html).toMatch(/<div class="bx-line bx-lit" data-box-line="tees"><dt>Tees<span class="bx-needs">(?:<[^>]+>)* ?Needs you<\/span><\/dt><dd>Not chosen yet<\/dd>/);
    expect(count(html, "Needs you")).toBe(1);
  });

  it("the machine's sentence is whole and comes FIRST, over the lines: on a short phone six lines would put it under the fold (S1)", () => {
    expect(html).toContain(`<p class="bx-stop" id="launch-dialog-stopped" data-box-stopped="">${TEES_SAYS}</p>`);
    expect(html.indexOf('class="bx-line'), "CONTROL: lines are drawn").toBeGreaterThan(0);
    expect(html.indexOf("data-box-stopped")).toBeLessThan(html.indexOf('class="bx-line'));
    expect(html.indexOf("data-box-stopped")).toBeGreaterThan(html.indexOf('class="bx-scroll"'));
  });

  it("a screen reader is told it is refused: the box is described by the sentence and its name says needs you (S2)", () => {
    expect(html).toMatch(/role="dialog"[^>]*aria-describedby="launch-dialog-stopped"/);
    expect(saidBy(html, "launch-dialog-title")).toBe(`Publish “${NAME}” to players: needs you`);
    // Not refused: described by nothing, and it asks, as today's does.
    const free = boxOf(FACTS);
    expect(free).not.toContain("aria-describedby");
    expect(saidBy(free, "launch-dialog-title")).toBe(`Publish “${NAME}” to players?`);
  });

  it("Publish is not drawn, on or off: the one filled press is the way out, a link, after Not yet", () => {
    expect(presses(html)).toEqual(["Not yet"]);
    expect(html).not.toContain(LAUNCH_WORDS.act);
    expect(html).not.toContain("Publishing");
    expect(html).toMatch(/<a class="bx-act" [^>]*href="\/event#default-tee"[^>]*>Choose tees on Event details<\/a>/);
    expect(count(html, 'class="bx-act"')).toBe(1);
    expect(html.indexOf('class="bx-act"')).toBeGreaterThan(html.indexOf('class="bx-quiet"'));
  });

  it("nothing is promised: not what players see, not what becomes fixed, not what is still open", () => {
    for (const k of ["fixed", "players", "open"]) expect(html, k).not.toContain(`data-launch-list="${k}"`);
    expect(html).not.toContain("Publishing opens scoring");
    expect(html).not.toContain("All 38 players are sent their tee time.");
  });

  it("the lines are all still there, with their Change: the way to put it right is on the line too", () => {
    expect(lineRows(html).map(([label]) => label)).toEqual(["Players", "Times", "Round", "Tees Needs you", "Allowance", "Ties"]);
    expect(count(html, 'class="bx-change"')).toBe(5);
  });

  it("a refusal about something no line holds lights none, and with no way out the foot has Not yet alone", () => {
    const dates = boxOf({ ...FACTS, launch: { enabled: false, refusal: "This tournament has no dates.", wayOut: null } });
    expect(dates).not.toContain("bx-lit");
    expect(dates).toContain('<p class="bx-stop" id="launch-dialog-stopped" data-box-stopped="">This tournament has no dates.</p>');
    expect(presses(dates)).toEqual(["Not yet"]);
    expect(dates).not.toContain('class="bx-act"');
  });

  it("today's box is handed no such thing: it has no refused state, as today (it is never opened refused)", () => {
    const src = readSource("src/components/launch/LaunchConfirm.tsx");
    const todays = src.slice(src.indexOf('<div className="dialog-backdrop" onClick={shut}>'));
    expect(todays.length, "CONTROL: today's box was read").toBeGreaterThan(2000);
    expect(todays).not.toMatch(/stopped|lines/);
    expect(clean(publishBox())).not.toContain("data-box-stopped");
  });
});

describe("a draw on the screen is saved first: the saved sheet's Times line stands aside (T1)", () => {
  const parts = (over: Partial<ComponentProps<typeof PublishBoxLook>> = {}): ComponentProps<typeof PublishBoxLook> => ({
    boxRef: { current: null },
    titleId: "launch-dialog-title",
    summary: SUMMARY,
    ...publishLines(FACTS),
    drawFirst: null,
    staysUnsaved: null,
    fixed: [],
    players: LISTS.players,
    open: null,
    refused: "",
    pending: false,
    keep: (href) => href,
    onShut: () => {},
    onLeave: () => {},
    onPublish: () => {},
    ...over,
  });
  const box = (over: Partial<ComponentProps<typeof PublishBoxLook>> = {}) => drawn(renderToStaticMarkup(<PublishBoxLook {...parts(over)} />));

  it("CONTROL: with no draw on the screen the Times line is drawn", () => {
    expect(box()).toContain('data-box-line="times"');
    expect(box()).not.toContain("data-draw-saved-first");
  });
  for (const replaces of [false, true]) {
    it(`a draw saved first (${replaces ? "in place of a saved sheet" : "none saved before"}): no Times line, the sentence says it, the other five stand`, () => {
      const html = box({ drawFirst: { replaces } });
      expect(html).not.toContain('data-box-line="times"');
      expect(html).not.toContain("every 10 minutes");
      expect(html).toContain("data-draw-saved-first");
      expect(html).toContain("these are the times players are sent.");
      expect(lineRows(html).map(([label]) => label)).toEqual(["Players", "Round", "Tees", "Allowance", "Ties"]);
    });
  }
  it("no sheet saved and a draw on the screen: never 'no tee times yet' over a sentence that says times go out", () => {
    const html = box({ ...publishLines({ ...FACTS, times: { round: "Round 1", groups: [], held: null } }), drawFirst: { replaces: false } });
    expect(html).not.toMatch(/no tee times yet/i);
  });
});

/* ------------------------------------------------------------------ what is not published, and what is not saved (29 Dec 2026) */

/** The sentence, word for word as it was signed, and today's box's own. */
const NOT_SAVED = "Somebody has no group, so publishing does not save the changes on your screen. To keep them, press Not yet and save them first.";
/** A later round's changes, which the press never saves (#1933). */
const LATER_NOT_SAVED = "Publishing does not save the changes on your screen. To keep them, press Not yet and save them first.";
const LATER_NOT_SAVED_TODAY = "Publishing does not save the changes on your screen. To keep them, press Cancel and save them first.";
const NOT_SAVED_TODAY = "Somebody has no group, so publishing does not save the changes on your screen. To keep them, press Cancel and save them first.";
const GOES_FIRST = "The draw on your screen is saved first, in place of the tee sheet you saved before, and these are the times players are sent.";
const ONE_OUT = "Round 1's tee times are not published: 1 player has no group.";
const EVERY_TEN = "Round 1, from 8:00 AM, every 10 minutes";

/** What is on the Tee times screen under the box: Round 1's changes with somebody left out, all placed, another round's, or nothing. */
type Screen = "left out" | "all placed" | "another round" | "nothing";
const said = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const partOf = (html: string, mark: string) => [...html.matchAll(new RegExp(`<p [^>]*${mark}[^>]*>([\\s\\S]*?)</p>`, "g"))].map((m) => said(m[1]));
const timesOf = (html: string) => {
  const line = html.match(/data-box-line="times"><dt>[\s\S]*?<\/dt><dd>([\s\S]*?)<\/dd>/);
  return line ? said(line[1]) : null;
};
function over(screen: Screen, props: Partial<ComponentProps<typeof LaunchConfirm>>): string {
  onScreen.draw = screen === "all placed" ? { stageId: "zz-r1", replaces: true, save: async () => ({ ok: true }) } : null;
  onScreen.unsaved = screen === "left out" ? "zz-r1" : screen === "another round" ? "zz-r2" : null;
  try {
    return drawn(publishBox({ drawn: { stageId: "zz-r1", launchOpen: OPEN, lists: LISTS }, ...props }));
  } finally {
    onScreen.draw = null;
    onScreen.unsaved = null;
  }
}
const newBox = (screen: Screen, times: PublishLineFacts["times"], more: Partial<PublishLineFacts> = {}, props: Partial<ComponentProps<typeof LaunchConfirm>> = {}) =>
  over(screen, { look: { Box: PublishBoxLook, ...publishLines({ ...FACTS, times, ...more }) }, ...props });

describe("the new box says what it does not publish and what it does not save: every line of the page's table, on the box as drawn", () => {
  const GROUPS = FACTS.times!.groups;
  const whole = { round: "Round 1", groups: GROUPS, held: null };
  const heldBack = (words: string, label = "Round 1") => ({ round: label, groups: GROUPS, held: words });
  const later = [["8:10 AM", 2], ["8:20 AM", 3]].map(([time, n]) => ({ name: `Group ${n}`, startHole: 1, time: String(time), playerIds: [`zz-p${n}`] }));

  const TABLE: { what: string; screen: Screen; times: PublishLineFacts["times"]; reads: string | null; notSaved: string | false }[] = [
    { what: "1 left out", screen: "nothing", times: heldBack(ONE_OUT), reads: ONE_OUT, notSaved: false },
    { what: "3 left out", screen: "nothing", times: heldBack("Round 1's tee times are not published: 3 players have no group."), reads: "Round 1's tee times are not published: 3 players have no group.", notSaved: false },
    { what: "a round with no label", screen: "nothing", times: heldBack("The tee times are not published: 1 player has no group.", ""), reads: "The tee times are not published: 1 player has no group.", notSaved: false },
    { what: "a league", screen: "nothing", times: heldBack("Week 1's tee times are not published: 1 player has no group.", "Week 1"), reads: "Week 1's tee times are not published: 1 player has no group.", notSaved: false },
    { what: "CONTROL: a knockout, match play or a cup's session first", screen: "nothing", times: null, reads: null, notSaved: false },
    { what: "CONTROL: all placed", screen: "nothing", times: whole, reads: EVERY_TEN, notSaved: false },
    { what: "CONTROL: the first group taken off, the next at 8:10 and 8:20", screen: "nothing", times: { ...whole, groups: later }, reads: "Round 1, from 8:10 AM, every 10 minutes", notSaved: false },
    { what: "CONTROL: no sheet saved", screen: "nothing", times: { ...whole, groups: [] }, reads: "Round 1: no tee times yet", notSaved: false },
    { what: "another round's changes on the screen", screen: "another round", times: whole, reads: EVERY_TEN, notSaved: LATER_NOT_SAVED },
    { what: "a good saved sheet, a half-made one on the screen", screen: "left out", times: whole, reads: EVERY_TEN, notSaved: NOT_SAVED },
    { what: "no sheet saved, a half-made one on the screen", screen: "left out", times: { ...whole, groups: [] }, reads: "Round 1: no tee times yet", notSaved: NOT_SAVED },
    { what: "the saved sheet leaves 1 out, and changes on the screen still do", screen: "left out", times: heldBack(ONE_OUT), reads: ONE_OUT, notSaved: NOT_SAVED },
  ];
  for (const row of TABLE) {
    it(row.what, () => {
      const html = newBox(row.screen, row.times);
      expect(timesOf(html)).toBe(row.reads);
      expect(partOf(html, "data-draw-not-saved"), "the sentence about the changes on the screen").toEqual(row.notSaved ? [row.notSaved] : []);
      expect(partOf(html, "data-draw-saved-first"), "nothing on this screen is saved first").toEqual([]);
    });
  }

  for (const [what, times] of [["a good sheet saved", whole], ["none saved", { ...whole, groups: [] }], ["a sheet saved that leaves 1 out", heldBack(ONE_OUT)]] as const) {
    it(`CONTROL: unsaved, all placed on the screen, ${what}: it is saved first, with no Times line and no word that it is not`, () => {
      const html = newBox("all placed", times);
      expect(partOf(html, "data-draw-saved-first")).toEqual([GOES_FIRST]);
      expect(timesOf(html)).toBeNull();
      expect(partOf(html, "data-draw-not-saved")).toEqual([]);
      expect(html).not.toContain("not published:");
    });
  }

  it("CONTROL: Round 1 whole, Round 2's sheet leaves 1 out: Times gives Round 1's, and What players see names both", () => {
    const round = (n: number, unplaced: number): PublishRound => ({ id: `zz-r${n}`, label: `Round ${n}`, teeSheetSaved: true, teeSheetPublished: false, teeSheetUnplaced: unplaced });
    const press = publishToPlayers({ status: "draft", launchRefusal: null, rounds: [round(1, 0), round(2, 1)] });
    if (!press.ok) throw new Error(press.refusal);
    const html = newBox("nothing", whole, {}, { lists: { ...LISTS, players: press.tells } });
    expect(timesOf(html)).toBe(EVERY_TEN);
    expect(said(html)).toContain("Tee times go out for Round 1. Round 2's tee times are not published: 1 player has no group.");
  });

  it("the sentence stands where the draw saved first is said: under the lines, over What players see, and names the box's own quiet button", () => {
    const html = newBox("left out", whole);
    const at = html.indexOf("data-draw-not-saved");
    expect(at).toBeGreaterThan(html.indexOf('data-box-line="ties"'));
    expect(at).toBeLessThan(html.indexOf('data-launch-list="players"'));
    expect(partOf(html, "data-draw-not-saved")[0]).toContain(`press ${presses(html)[0]} and`);
  });

  it("CONTROL: a box that is stopped publishes nothing, so it says nothing of what publishing does not save", () => {
    const html = newBox("left out", whole, { launch: { enabled: false, refusal: "This tournament has no dates.", wayOut: null } });
    expect(html, "the box is stopped").toContain("data-box-stopped");
    expect(html).not.toContain("data-draw-not-saved");
    expect(html).not.toContain("does not save the changes");
  });

  it("a look cannot be drawn without being told: `staysUnsaved` is one of its parts, and never optional", () => {
    const src = readSource("src/components/launch/LaunchConfirm.tsx");
    const parts = src.slice(src.indexOf("export interface PublishBoxParts"), src.indexOf("export interface PublishLook"));
    expect(parts).toMatch(/\bstaysUnsaved: string \| null;/);
  });
});

describe("today's box and the changes on the screen that nobody saves (no row held its sentence before 29 Dec 2026)", () => {
  it("CONTROL: somebody left out: the sentence, ending with its own button, and no word of a draw saved first", () => {
    const html = over("left out", {});
    expect(partOf(html, "data-draw-not-saved")).toEqual([NOT_SAVED_TODAY]);
    expect(presses(html)[0]).toBe("Cancel");
    expect(html).not.toContain("data-draw-saved-first");
  });
  it("another round's changes: said, and no word of somebody with no group", () => {
    expect(partOf(over("another round", {}), "data-draw-not-saved")).toEqual([LATER_NOT_SAVED_TODAY]);
  });
  it("CONTROL: nothing on the screen, or everybody placed: it is not said", () => {
    for (const screen of ["nothing", "all placed"] as const) expect(over(screen, {}), screen).not.toContain("data-draw-not-saved");
    expect(partOf(over("all placed", {}), "data-draw-saved-first")).toEqual([GOES_FIRST]);
  });
});

const finalBox = (over: Partial<ComponentProps<typeof FinalConfirm>> = {}) =>
  renderToStaticMarkup(
    <FinalConfirm
      name={NAME}
      askingUnplayed=""
      confirmingDelete={false}
      confirmingStatus={null}
      askingFirst={false}
      pending={false}
      deletesOnComplete={false}
      firstPlace={<p data-first-place="">First place: Kit Rowan, on countback.</p>}
      onShutUnplayed={() => {}}
      onCompleteAnyway={() => {}}
      onShutDelete={() => {}}
      onCompleteIt={() => {}}
      onShutStatus={() => {}}
      onConfirmStatus={() => {}}
      {...over}
    />,
  );
const ASKED = "Round 2 has no scores. Completing closes it as not played.";

describe("the boxes that make the results final, with no look handed in, are today's", () => {
  it("nothing open draws nothing", () => {
    expect(finalBox()).toBe("");
    expect(finalBox({ look: FinalBoxLook })).toBe("");
  });
  it("the confirmation: Cancel, then the act; and Reopen's own", () => {
    const html = clean(finalBox({ confirmingStatus: "completed" }));
    expect(html).toContain('class="dialog"');
    expect(html).not.toContain("data-look");
    expect(saidBy(html, "status-dialog-title")).toBe(`Complete “${NAME}”?`);
    expect(presses(html)).toEqual(["Cancel", ACT_WORDS.final]);
    expect(html).toContain(FINAL_SAYS);
    expect(presses(clean(finalBox({ confirmingStatus: "live" })))).toEqual(["Cancel", "Reopen tournament"]);
  });
  it("the unplayed rounds and the plan's terms keep their presses", () => {
    expect(presses(clean(finalBox({ askingUnplayed: ASKED })))).toEqual(["Keep playing", "Complete anyway"]);
    expect(presses(clean(finalBox({ confirmingDelete: true, deletesOnComplete: true })))).toEqual(["Cancel", "Complete it"]);
  });
});

describe("the boxes that make the results final, in the look handed in", () => {
  const look = (over: Partial<ComponentProps<typeof FinalConfirm>>) => drawn(finalBox({ look: FinalBoxLook, ...over }));
  it("the confirmation asks (an alertdialog), is named and described as today's, and says Not yet, then the act", () => {
    const html = look({ confirmingStatus: "completed" });
    expect(count(html, 'role="alertdialog"')).toBe(1);
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-describedby="status-dialog-body"');
    expect(saidBy(html, "status-dialog-title")).toBe("Make results final?");
    expect(html, "the box does not say which event it is for").toMatch(new RegExp(`<p class="bx-kicker">${NAME}</p>`));
    expect(html).toContain(FINAL_SAYS);
    expect(html).toContain("First place: Kit Rowan, on countback.");
    expect(presses(html)).toEqual(["Not yet", ACT_WORDS.final]);
    expect(count(html, 'data-look="card"')).toBe(1);
  });
  it("Reopen says what going back does, and asks nobody who won", () => {
    const html = look({ confirmingStatus: "live" });
    expect(saidBy(html, "status-dialog-title")).toBe(`Reopen “${NAME}”?`);
    expect(html).toContain(REOPEN_SAYS);
    expect(REOPEN_SAYS).toBe(
      "The boards stop reading Final. Rounds stay closed: reopen the round whose cards you need to change. Then press Make results final again. The champion and prize winners go back to be confirmed again. Prizes measured on the course, such as nearest the pin, keep their winners.",
    );
    expect(html).not.toContain("data-first-place");
    expect(presses(html)).toEqual(["Not yet", "Reopen tournament"]);
  });
  it("the unplayed rounds keep the server's question and their own two presses", () => {
    const html = look({ askingUnplayed: ASKED });
    expect(html).toContain(ASKED);
    expect(html).toContain('aria-labelledby="complete-unplayed-title"');
    expect(presses(html)).toEqual(["Keep playing", "Make results final"]);
    expect(html).toContain("data-first-place");
    // On the free plan the next box asks who won, so this one does not.
    expect(look({ askingUnplayed: ASKED, deletesOnComplete: true })).not.toContain("data-first-place");
  });
  it("the plan's terms: the way to keep it first, the terms word for word, the report to take away, then the press", () => {
    const html = look({ confirmingDelete: true, deletesOnComplete: true, keepOffer: "The Club plan keeps every event." });
    const at = (part: string) => html.indexOf(part);
    expect(at("Want to keep it? The Club plan keeps every event.")).toBeGreaterThan(-1);
    expect(html).toContain('href="/organization#plan"');
    expect(at(WIPE_ON_CLOSE.slice(0, 20))).toBeGreaterThan(at("Want to keep it?"));
    expect(html).toMatch(/<a [^>]*href="\/reports\/final"[^>]*>Open the final report<\/a>/);
    expect(html).toMatch(/<a [^>]*href="\/reports"[^>]*>Go to Results<\/a>/);
    expect(html.lastIndexOf("Make results final")).toBeGreaterThan(at("Go to Results"));
    expect(presses(html)).toEqual(["Not yet", "Make results final"]);
  });
  it("while the play-off question is open the box's own presses are put away", () => {
    expect(presses(look({ confirmingStatus: "completed", askingFirst: true }))).toEqual([]);
  });
});

describe("nobody is sent the new look until a box in it is opened", () => {
  const ROOT = process.cwd();
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return name === "__tests__" ? [] : files(full);
      return /\.tsx?$/.test(name) ? [relative(ROOT, full).split("\\").join("/")] : [];
    });
  /** A file that brings the look, or its sheet, with itself: an import at the top. `import type` brings nothing. */
  const brings = (src: string) => /^import (?!type )[^;]*from "[^"]*\/(?:BoxLook|box-sheet)";/m.test(src);
  const OWN = ["src/components/launch/BoxLook.tsx"];

  it("no file imports BoxLook or its sheet at the top: it is loaded when the box is pressed", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const all = files(join(ROOT, "src"));
    expect(all.length).toBeGreaterThan(500);
    expect(all.filter((f) => !OWN.includes(f) && brings(readSource(f)))).toEqual([]);
  });
  it("CONTROL: an import at the top is found, a type's is not, and the look does bring its own sheet", () => {
    expect(brings('import { PublishBoxLook } from "../launch/BoxLook";')).toBe(true);
    expect(brings('import { BOX_CSS } from "./box-sheet";')).toBe(true);
    expect(brings('import type { PublishBoxParts } from "./LaunchConfirm";')).toBe(false);
    expect(brings(readSource("src/components/launch/BoxLook.tsx"))).toBe(true);
  });
  it("the two boxes take the look as a hand-in and name no look of their own", () => {
    for (const f of ["LaunchConfirm", "FinalConfirm"]) {
      const src = readSource(`src/components/launch/${f}.tsx`);
      expect(src, f).toMatch(/look\?: (?:PublishLook|ComponentType<FinalBoxParts>) \| null;/);
      expect(src, f).toMatch(/look(?:: Look)? = null,/);
      expect(src, f).not.toContain("CardLook");
      expect(src, f).not.toContain("BOX_CSS");
    }
  });
  it("the Now press hands the Publish box its look only where the lines for one came with it, and loads it when pressed", () => {
    const src = readSource("src/components/next/NowPress.tsx");
    // Loaded by a press, as a part of its own; never asked for unless the layout handed the lines in (the new Home is shown).
    // The look did not come: the box is today's, which says everything the look says.
    expect(src.replace(/\s+/g, " ")).toContain('import("../launch/BoxLook").then( ({ PublishBoxLook }) => PublishBoxLook, () => null, )');
    expect(src).toContain("looked ? loadLook() : null");
    expect(src).toContain("usePublishBox(!!publish?.box)");
    // Both presses hand the box the look and its lines as ONE thing, or no look at all.
    // Every press hands the box the look and its lines as ONE thing, in the one place the box is mounted.
    expect(src.match(/look=\{lookOf\(got, publish\.box\)\}/g)).toHaveLength(1);
    expect(src).toContain("got.Box && box ? { Box: got.Box, ...box } : null");
    // The lines are the server's answer: the type only, never the rule.
    expect(src).toContain('import type { PublishLines } from "@/lib/domain/publish-lines";');
    expect(src).toContain("box: PublishLines | null;");
  });
  it("the status card hands its Publish box no look, and the final boxes theirs only where the new Home is shown, fetched late", () => {
    const src = readSource("src/components/LifecycleBar.tsx");
    // The final boxes are the one path's since K7 piece H4 (`useStatusMoves`): the card draws them only where it presses.
    const moves = readSource("src/components/launch/useStatusMoves.tsx");
    expect(moves).toContain("<FinalConfirm");
    expect(src).toContain("{!homeShown && moves.boxes}");
    expect(src).toContain("<LaunchConfirm");
    // One hand-in, the final boxes': the card's own Launch is handed none, and is not drawn where Home is shown (`launchHere`).
    expect(src.match(/\blook=/g)).toBeNull();
    expect(moves.match(/\blook=/g)).toHaveLength(1);
    expect(moves.replace(/\s+/g, " ")).toContain("<FinalConfirm look={look}");
    // Asked of the one switch, and nothing is fetched without it.
    // The card holds no screen condition of its own: the page said it (`launchHere`), from the one switch.
    expect(src).toContain("const homeShown = !launchHere;");
    expect(src).not.toMatch(/shown\??\.has\(/);
    expect(readSource("src/app/(app)/dashboard/page.tsx")).toContain('launchHere={!shown.has("home")}');
    // Fetched late, and only where the boxes stand apart from the press (a place to mount them is handed in: the new Home).
    expect(moves.replace(/\s+/g, " ")).toMatch(/useEffect\(\(\) => \{ if \(!apart\) return; [^]*?import\("\.\/BoxLook"\)\.then\(\(\{ FinalBoxLook \}\)/);
    expect(moves).toContain("const apart = mount !== null;");
    expect(moves).toContain("useState<ComponentType<FinalBoxParts> | null>(null)");
    expect(moves).not.toMatch(/from "\.\/BoxLook"/);
    // The status card hands no place: its boxes are today's, in place.
    expect(src).toMatch(/useStatusMoves\(\{[^}]*\}, null\)/);
    for (const part of ["src/components/home/HomeDock.tsx", "src/components/home/HomeMore.tsx"]) expect(readSource(part), part).toMatch(/useStatusMoves\(\w+, themed\)/);
  });
  it("a busy final box says so on its filled button, each in its own act's words; at rest it says the act (S5)", () => {
    const busy = (over: Partial<ComponentProps<typeof FinalConfirm>>) => drawn(finalBox({ look: FinalBoxLook, pending: true, ...over }));
    const actOf = (html: string) => /<button type="button" class="bx-act"[^>]*>([^<]*)<\/button>/.exec(html)?.[1];
    expect(actOf(busy({ confirmingStatus: "completed" }))).toBe("Making final…");
    expect(actOf(busy({ confirmingStatus: "live" }))).toBe("Reopening…");
    expect(actOf(busy({ confirmingDelete: true, deletesOnComplete: true }))).toBe("Completing…");
    expect(actOf(busy({ askingUnplayed: "zz Round 2 has no scores." }))).toBe("Completing…");
    expect(actOf(drawn(finalBox({ look: FinalBoxLook, confirmingStatus: "completed" })))).toBe(ACT_WORDS.final);
    expect(busy({ confirmingStatus: "completed" })).toMatch(/class="bx-act" disabled=""/);
  });
});

/**
 * THE KEYBOARD IN A BOX IS ONE RULE (M3 of the code read, 28 Dec 2026): `boxKey`, listened for by `useBoxKeyboard`. The Publish
 * box had it as its own effect and the final boxes had none. The rule is worked here key by key, without a browser; that the
 * focus really arrives and goes back is the browser proof's (H7).
 */
describe("the keyboard in a box", () => {
  const STOPS = ["link", "not-yet", "act"] as const;
  const key = (k: string, shiftKey = false) => ({ key: k, shiftKey });

  it("Escape shuts the box, and does nothing while it is busy", () => {
    expect(boxKey(key("Escape"), STOPS, "act", false, false)).toEqual({ does: "shut" });
    expect(boxKey(key("Escape"), STOPS, "act", false, true)).toBeNull();
    // With nothing to land on it still shuts: Escape asks nothing of the stops.
    expect(boxKey(key("Escape"), [], null, true, false)).toEqual({ does: "shut" });
  });

  it("Tab past the last stop goes to the first, Shift+Tab before the first goes to the last", () => {
    expect(boxKey(key("Tab"), STOPS, "act", false, false)).toEqual({ does: "go", to: "link" });
    expect(boxKey(key("Tab", true), STOPS, "link", false, false)).toEqual({ does: "go", to: "act" });
  });

  it("between two stops the browser moves it: the rule says nothing", () => {
    expect(boxKey(key("Tab"), STOPS, "link", false, false)).toBeNull();
    expect(boxKey(key("Tab"), STOPS, "not-yet", false, false)).toBeNull();
    expect(boxKey(key("Tab", true), STOPS, "act", false, false)).toBeNull();
  });

  it("from the box itself, or from outside it, Tab comes in at the first stop and Shift+Tab at the last", () => {
    expect(boxKey(key("Tab"), STOPS, null, true, false)).toEqual({ does: "go", to: "link" });
    expect(boxKey(key("Tab", true), STOPS, null, true, false)).toEqual({ does: "go", to: "act" });
  });

  it("with nothing to land on (both buttons off while a press is on its way) the keyboard waits in the box", () => {
    expect(boxKey(key("Tab"), [], null, true, true)).toEqual({ does: "wait" });
    expect(boxKey(key("Tab", true), [], null, true, true)).toEqual({ does: "wait" });
  });

  it("busy holds Escape only: Tab still goes round", () => {
    expect(boxKey(key("Tab"), STOPS, "act", false, true)).toEqual({ does: "go", to: "link" });
  });

  it("any other key is not the box's", () => {
    for (const k of ["Enter", " ", "ArrowDown", "a"]) expect(boxKey(key(k), STOPS, "act", false, false), k).toBeNull();
  });

  it("the stops are today's links and live buttons, and what the play-off question adds to type in", () => {
    expect(BOX_STOPS.startsWith("a[href], button:not([disabled])")).toBe(true);
    expect(BOX_STOPS).toContain("input:not([disabled])");
  });

  const LAUNCH = "src/components/launch";
  const inLaunch = readdirSync(join(process.cwd(), LAUNCH)).filter((f) => /\.tsx?$/.test(f));

  it("one file under launch/ listens for a key, and one line of it asks for Escape", () => {
    expect(inLaunch.length, "CONTROL: the folder was read").toBeGreaterThanOrEqual(5);
    const listens = inLaunch.filter((f) => /addEventListener\(\s*"keydown"|onKeyDown=|e\.key\b/.test(readSource(`${LAUNCH}/${f}`)));
    expect(listens).toEqual(["useBoxKeyboard.ts"]);
    expect(count(readSource(`${LAUNCH}/useBoxKeyboard.ts`), 'e.key === "Escape"')).toBe(1);
  });

  it("the Publish box calls the rule with what it always had, and holds no effect of its own", () => {
    const src = readSource(`${LAUNCH}/LaunchConfirm.tsx`);
    expect(src).toContain("useBoxKeyboard(box, { busy: pending, onShut: onClose });");
    expect(src).not.toMatch(/\buseEffect\b/);
  });

  it("the final box in the new look calls it: busy while the press is on its way or the play-off question is open", () => {
    const src = readSource(`${LAUNCH}/BoxLook.tsx`);
    expect(src).toContain("useBoxKeyboard(box, { busy: pending || askingFirst, onShut });");
    const html = drawn(finalBox({ look: FinalBoxLook, confirmingStatus: "completed" }));
    // The box can take the focus as it opens, and it is the dialog itself that does.
    expect(html).toMatch(/<div class="bx-box" role="alertdialog"[^>]*tabindex="-1"/);
  });

  it("each final box in the look is its own: the next is never drawn into the last one's buttons", () => {
    const src = readSource(`${LAUNCH}/FinalConfirm.tsx`);
    for (const kind of ["unplayed", "delete", "final", "reopen"]) expect(src, kind).toContain(`<Look key="${kind}" {...shared} kind="${kind}"`);
  });

  it("today's final boxes are not given it: with no look handed in nothing of them changes", () => {
    const src = readSource(`${LAUNCH}/FinalConfirm.tsx`);
    expect(src).not.toContain("useBoxKeyboard");
    expect(src).not.toMatch(/tabIndex|\bref=/);
    expect(readSource("src/components/LifecycleBar.tsx")).not.toContain("useBoxKeyboard");
    expect(clean(finalBox({ confirmingStatus: "completed" }))).not.toContain("tabindex");
  });
});
