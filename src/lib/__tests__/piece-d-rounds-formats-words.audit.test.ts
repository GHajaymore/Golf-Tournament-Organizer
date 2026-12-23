import "dotenv/config";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { PrismaClient } from "@prisma/client";
import type { RoundsCardProps } from "@/components/rounds/RoundsCard";
import type { Seed } from "./rounds-card-fixture";
import type { Screen } from "./untouched-money-box-harness";

/**
 * THE ALLOWANCE REFUSAL ON ROUNDS & FORMATS NAMES THE CONTROL PRESSED ON THAT SCREEN (the Golf Product Lead's ruling "The allowance
 * refusal on Rounds & formats", 23 Dec 2026, its rows RF-1 to RF-13). Hard cases written before the build, by the Test Engineer, not
 * the builder.
 *
 * Pressed as the secretary presses them: the Rounds & formats card (`RoundsCard`) drawn without a browser (`pressable`), its allowance
 * doors the REAL ones (`setStageAllowance`, `setStageAllowanceWeights`), against real rows. So whatever shape the build gives "which
 * control was pressed" on its way to the door, these rows do not know it and need no edit: the screen sends what it sends, the club
 * answers, and what the secretary reads is compared, exactly, with the ruling's sentence. A throwaway club under its own mark,
 * invented names, `@example.invalid`, found and dropped by the mark before and after.
 *
 * Two organizers. A's screen is drawn with the figures A saw; B (another screen) then stores another figure straight into the row; A
 * presses. Four ways of sending the allowance on this screen (the ruling's table): A `Use the standard` on the shut line, B the
 * standard radio then Save, C the `100%` radio then Save, D `Another figure` then Save; E the Teams & pairs panel opened inside the
 * editor for a team round, which draws `Back to ...` itself.
 *
 *   RF-1   individual round, standard 95%: A saw 80%, B saved 90%, A presses Use the standard: "Changed to 90% on another screen.
 *          You pressed Use the standard: press it again to replace it."; 90% kept; no "Back to"            RED on 3b388da95
 *   RF-2   Best Ball, sides drawn: A saw 80%, B 60%, Use the standard: the same sentence at 60%; no "each side's own", no "Back to"
 *                                                                                                            RED on 3b388da95
 *   RF-3   Best Ball, sides NOT drawn: the same sentence; no "85%"                                           RED on 3b388da95
 *   RF-4   Greensomes: A saw a flat 50%, B a flat 40%, Use the standard: the sentence at 40%; no "the split" RED on 3b388da95
 *   RF-5a  Best Ball: A saw 80%, B took the figure off, Use the standard: Saved, no refusal, 0 held        (control) green
 *   RF-5b  Greensomes: A saw a flat 50%, B took it off, Use the standard: Saved, no refusal, 0 held       (control) green
 *   RF-6   two rounds at 80%, B saved 90% on the second, one press of Use the standard: sentence 4 of the ruling; round 1 at the
 *          standard, round 2's 90% kept; `saysChangedElsewhere` answers yes                                  RED on 3b388da95
 *   RF-7   editor, radio 95%, Save, B 90%: "... You chose 95%: choose it again to replace it."             RED on 3b388da95
 *   RF-8   editor, radio 100%, Save, B 90%: "... You chose 100%: choose it again to replace it."; no "You typed"
 *                                                                                                            RED on 3b388da95
 *   RF-9   editor, Another figure 95 (the standard), Save, B 90%: "... You typed 95%: type it again to replace it."; no "pressed"
 *                                                                                                            RED on 3b388da95
 *   RF-10  editor over two rounds whose standards differ, radio Each round's own, B 90% on round 1: "zz Round 1: Changed to 90% on
 *          another screen. You chose Each round's own: choose it again to replace it."                     RED on 3b388da95
 *          A guard: not reachable with today's formats (the tripwire RF-10t, in the guard file, says the day it is)
 *   RF-11  A saw 80%, B typed 95% (the standard), A presses Use the standard / the 95% radio: "Changed to 95% on another screen. That
 *          is the standard."; never "press it again". The door SAVES (the build, 6ed22a50e): RF-11c asserts it    RED on 3b388da95
 *   RF-12  after RF-1, the page read again: the line reads 90%, `Use the standard for Allowance` still there, "The standard is 95%"
 *          beside it, the button's text exactly "Use the standard"                                          (control) green
 *   RF-13  Greensomes opened in the Rounds & formats editor, the Teams & pairs panel's Back to the split pressed over B's 40%: the
 *          earlier ruling's sentence, unchanged                                                              (control) green
 *   RF-14  (the screen half; the source half is `piece-d-rounds-formats-words-guard.test.ts`): every "You pressed X" in RF-1 to RF-6
 *          and RF-13 quotes a button the screen draws at that moment
 *
 * THE SPLIT STEP (the Golf Product Lead's "The kind each, the split step's words, RF-10", 23 Dec 2026, 2). Use the standard on a
 * side's round whose committee split is held also puts the round back on its format's own split, as the step after the figure, and
 * that step says what it saw. Greensomes, whose own split is Appendix C's 60 / 40; A's screen drawn with the committee's 70 / 30.
 *   RF-15  no flat figure, B stored 55 / 45: "Changed to the 55 / 45 split on another screen. You pressed Use the standard: press it
 *          again to replace it."; 55 / 45 kept; no "Back to", no "That is the standard"
 *   RF-16  after RF-15 the SAME button pressed again, the page not read again in between: Saved, no split held, no flat figure.
 *          RED until the card takes the split the refusal named (`changed.weights`) as seen (finding F1; the team cures it)
 *   RF-16p the same, with the page read again first (the card asks for it, `router.refresh`): Use the standard still drawn (the
 *          split is still the committee's); pressed: Saved; read again, the line is no longer changed
 *   RF-17  flat 50% and 70 / 30, B stored 55 / 45: the flat figure off, 55 / 45 kept, the RF-15 sentence and nothing added
 *   RF-18  70 / 30, B took it off: "Allowance saved." and nothing after it; no refusal; nothing held; no handicap split line in
 *          Recent changes (the ruling's "not established" item, `teams.ts` afterTermChange)
 *   RF-19  B stored 60 / 40, the format's own split typed as the committee's: the sentence with "the 60 / 40 split" and "press it
 *          again"; never "That is the standard"
 *   RF-20  two Greensomes rounds at 70 / 30, B stored 55 / 45 on the second: "zz Round 2: <the sentence> zz Round 1 was changed."
 *   RF-16c (control) after RF-15, a THIRD screen stores 65 / 35, A presses again before the page is read again: refused naming
 *          65 / 35, kept. Taking the refused split as seen is not leave to clear whatever is held
 *   RF-11c (was `it.todo`) the door's half of RF-11: Saved, sentence 5 after it, 95% held
 *
 * THE FIGURE STEP PRESSED AGAIN (the team's decision of 23 Dec on finding F1: cure it; the card takes the refused figure as seen).
 * Written before the cure, so RF-16 and RF-21 are RED until it lands. The page is never drawn again between the presses here: the
 * card's `router.refresh` is only counted, so a press again is made over the stale screen, as a quick second tap is.
 *   RF-21  A saw 80%, B stored 90%, Use the standard refused naming 90%; A presses it again: Saved, the standard held (0), off 14
 *   RF-21c (control) the same, then a THIRD screen stores 70%; A presses again: refused naming 70%, 70% kept, off 10
 *
 * RF-10's option is not reachable with today's formats: every individual stroke and Stableford format recommends 95%, so two singles
 * rounds never differ and the editor never draws "Each round's own" over two of them. The card is handed the second round's standard
 * as 100%, as a loader would hand it if a format did differ; the club's rows are two medals. Said in the hand-back.
 *
 * The figure (Rules of Handicapping 2024, 6.1b and 6.2, Appendix C; worked by hand, not by the app's route): off 12.4, slope 131,
 * rating 71.2, par 71, Course Handicap = 12.4 x 131 / 113 + (71.2 - 71) = 14.5752. At B's 90% 13.1177, plays off 13; had the
 * standard been written over it, 95% gives 13.8464, off 14. RF-1 asserts the 13 from the figure kept.
 *
 * Planted faults: `N/qa-breaks-piece-d-rounds-formats-words-2026-12-23.json` (way A answered Back to 95%; a figure in the button's
 * text; "You typed 100%" left on the 100% radio; "press it again" left on sentence 5), and for the split step and RF-10
 * `N/qa-breaks-piece-d-split-step-words-2026-12-23.json` (the split cleared blind; the split said as a flat figure; Back to the
 * split answered to way A; "That is the standard." on RF-19; Each round's own answered as You chose 95%).
 *
 *   npx vitest run --config vitest.audit.config.ts piece-d-rounds-formats-words
 */

/** Every press that reached the club, still being answered: a real door answers long after a moment has passed. */
const doors = vi.hoisted(() => ({ pending: [] as Promise<unknown>[], calls: 0, splitCalls: 0, readsAgain: 0 }));
vi.mock("@/app/actions/teams", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/actions/teams")>();
  const watched =
    <A extends unknown[], R>(door: (...args: A) => Promise<R>, split = false) =>
    (...args: A): Promise<R> => {
      doors.calls += 1;
      if (split) doors.splitCalls += 1;
      const answer = door(...args);
      doors.pending.push(answer);
      return answer;
    };
  return { ...real, setStageAllowance: watched(real.setStageAllowance), setStageAllowanceWeights: watched(real.setStageAllowanceWeights, true) };
});
/** The card's other doors: none of them is pressed here, and none reads a row. */
const otherDoors = vi.hoisted(
  () => () =>
    new Proxy({} as Record<string, unknown>, {
      has: () => true,
      get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined),
    }),
);
vi.mock("@/app/actions/attendance", otherDoors);
vi.mock("@/app/actions/committee-figure", otherDoors);
vi.mock("@/app/actions/courses", otherDoors);
vi.mock("@/app/actions/cup", otherDoors);
vi.mock("@/app/actions/rounds", otherDoors);
vi.mock("@/app/actions/tournament", otherDoors);
vi.mock("next/navigation", () => ({
  // The page read again is counted, not done: a row that needs it draws the club's rows itself (RF-16p).
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => void (doors.readsAgain += 1) }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/stages",
  redirect: () => {},
  notFound: () => {},
}));
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", async () => {
  const react = await import("react");
  return { default: ({ children, ...rest }: { children?: unknown } & Record<string, unknown>) => react.createElement("a", rest as never, children as never) };
});
vi.mock("@/components/scope-lock-focus", () => ({ SCOPE_LOCK_BANNER_ID: "scope-lock-banner", focusScopeLockBanner: () => {} })); // it watches the page
vi.mock("@/lib/bring-into-view", async (original) => ({ ...(await original<typeof import("@/lib/bring-into-view")>()), bringIntoView: () => {} })); // it measures the page
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { RoundsCard } = await import("@/components/rounds/RoundsCard");
const { round, roundsProps } = await import("./rounds-card-fixture");
const { draw, saying, settled, the, typeInto } = await import("./untouched-money-box-harness");
const { act } = await import("./pressable");
const { saysChangedElsewhere } = await import("@/lib/domain/seen-figure");

/** The plain client, for set-up, the other screen and clean-up. */
const plain = new PrismaClient();
const MARK = "zz-piece-d-rf-audit";
const RUN = `${process.pid}`;
const NBSP = String.fromCharCode(160);
const ANOTHER = "on another screen";
/** The committee's figures A's screens were drawn with, put back before every row. */
const SAW = { medal: 80, bestBall: 80, greensomes: 50 } as const;
/** Appendix C, greensomes: 60% of the lower course handicap, 40% of the higher (what the loader hands the panel). */
const GREENSOMES_SPLIT = [60, 40];
/** RF-10: the standard the card is told the second round has, so the two differ (see the head). */
const ANOTHER_STANDARD = 100;
/** 12.4 x 131 / 113 + (71.2 - 71), worked by hand (see the head). */
const COURSE_HANDICAP = 14.5752;
/** What a player off 12.4 plays off at a figure: taken of the exact course handicap, rounded once, .5 up. */
const playsOff = (percent: number) => Math.floor((COURSE_HANDICAP * percent) / 100 + 0.5);

interface Club {
  event: string;
  medal: string;
  medal2: string;
  bestBall: string;
  bestBallUndrawn: string;
  greensomes: string;
  greensomes2: string;
  session: Record<string, string>;
}
let club: Club;

/** By the mark, the club's tournaments first; its owner's membership goes with the club and the user. */
async function scrub() {
  const orgs = await plain.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  await plain.event.deleteMany({ where: { OR: [{ name: { startsWith: MARK } }, { organizationId: { in: orgs.map((o) => o.id) } }] } });
  await plain.organization.deleteMany({ where: { name: { startsWith: MARK } } });
  await plain.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

async function makeClub(): Promise<Club> {
  await scrub();
  const email = `${MARK}-${RUN}@example.invalid`;
  const user = await plain.user.create({ data: { email, name: `${MARK} secretary`, emailVerifiedAt: new Date() } });
  const org = (await plain.organization.create({ data: { name: `${MARK} club`, kind: "club", members: { create: [{ userId: user.id, role: "owner" }] } } })).id;
  const event = (
    await plain.event.create({
      data: {
        organizationId: org, name: `${MARK} Spring Medal`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${RUN}`,
      },
    })
  ).id;
  await plain.account.create({ data: { eventId: event, email, name: `${MARK} secretary`, role: "admin" } });
  const stage = (position: number, format: string, handicapAllowance: number, countBest = 0) =>
    plain.stage.create({ data: { eventId: event, position, type: "Stroke Play Round", format, scoringBasis: "net", holes: 18, handicapAllowance, countBest } });
  const medal = (await stage(0, "Stroke Play", SAW.medal)).id;
  const medal2 = (await stage(1, "Stroke Play", SAW.medal)).id;
  const bestBall = (await stage(2, "Best Ball", SAW.bestBall, 1)).id;
  const bestBallUndrawn = (await stage(3, "Best Ball", SAW.bestBall, 1)).id;
  const greensomes = (await stage(4, "Greensomes", SAW.greensomes)).id;
  const greensomes2 = (await stage(5, "Greensomes", SAW.greensomes)).id;
  const players: string[] = [];
  for (let seed = 1; seed <= 7; seed += 1) {
    players.push(
      (
        await plain.player.create({
          data: { eventId: event, name: `${MARK} Player ${seed}`, email: `${MARK}-p${seed}-${RUN}@example.invalid`, handicap: 12.4, seed, status: "confirmed" },
        })
      ).id,
    );
  }
  // The drawn Best Ball round's sides, its own: a four and a three, best 1 counting. The undrawn round has none, and the club has no
  // tournament-wide sides (`stageId` null) for it to fall back on.
  for (const [n, side] of [players.slice(0, 4), players.slice(4)].entries()) {
    const team = await plain.team.create({ data: { eventId: event, stageId: bestBall, name: `${MARK} side ${n + 1}`, seed: n + 1 } });
    await plain.teamMember.createMany({ data: side.map((playerId, position) => ({ teamId: team.id, playerId, position })) });
  }
  return {
    event, medal, medal2, bestBall, bestBallUndrawn, greensomes, greensomes2,
    session: { eventId: event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" },
  };
}

/** Every round back to what A's screens were drawn with. */
async function drawn() {
  await plain.event.update({ where: { id: club.event }, data: { status: "draft" } });
  for (const id of [club.medal, club.medal2]) await plain.stage.update({ where: { id }, data: { handicapAllowance: SAW.medal } });
  for (const id of [club.bestBall, club.bestBallUndrawn]) await plain.stage.update({ where: { id }, data: { handicapAllowance: SAW.bestBall } });
  for (const id of [club.greensomes, club.greensomes2]) await plain.stage.update({ where: { id }, data: { handicapAllowance: SAW.greensomes, allowanceWeights: [] } });
}

/** Another screen stores this figure, now, after A's screen was drawn and before A's press. */
const storedElsewhere = (stageId: string, handicapAllowance: number) => plain.stage.update({ where: { id: stageId }, data: { handicapAllowance } });
/** What the club holds of the round's committee figure, read straight from the row (0 for none). */
const heldOn = async (stageId: string) => (await plain.stage.findUniqueOrThrow({ where: { id: stageId }, select: { handicapAllowance: true } })).handicapAllowance;

/** A round on A's card, by its real id, at the committee figure A saw. */
const seedOf = (n: number, id: string, format: string, share: number, weights: number[] = []): Seed =>
  round(n, { id, label: `zz Round ${n}`, format, share, weights, countBest: format === "Best Ball" ? 1 : 0 });

/** The card as the page hands it: a Greensomes round's panel is given its split, as its loader gives it (`roundSplitShares`): the committee's where one is held, else the format's own. */
function propsOf(seeds: readonly Seed[], patch?: (p: RoundsCardProps) => void): RoundsCardProps {
  const p = roundsProps(seeds);
  seeds.forEach((s, i) => {
    if (s.format !== "Greensomes") return;
    const view = p.stages[i].teamScoring;
    if (view) p.stages[i] = { ...p.stages[i], teamScoring: { ...view, shares: s.weights.length > 0 ? [...s.weights] : GREENSOMES_SPLIT } };
  });
  patch?.(p);
  return p;
}

let screen: Screen | null = null;
/** A's screen, drawn with what A saw. */
async function opens(seeds: readonly Seed[], patch?: (p: RoundsCardProps) => void): Promise<Screen> {
  screen = await draw(createElement(RoundsCard, propsOf(seeds, patch)));
  return screen;
}

/** Until every press that reached the club is answered and drawn; a change to several rounds sends them one after another. */
async function theClubAnswers() {
  for (let turn = 0; turn < 40; turn += 1) {
    const waiting = doors.pending.splice(0);
    if (waiting.length > 0) {
      await act(async () => {
        await Promise.allSettled(waiting);
      });
    }
    await settled();
    if (turn > 1 && waiting.length === 0 && doors.pending.length === 0) return;
  }
}

/** A button by the name a person or a screen reader has for it, pressed, and the club's answer drawn. */
async function presses(on: Screen, name: string) {
  on.press(saying(on, name));
  await theClubAnswers();
}
/** One of the editor's choices, chosen. */
async function chooses(on: Screen, value: string) {
  on.fire(the(on, `the answer ${value}`, (n) => n.nodeName === "INPUT" && n.props.type === "radio" && n.props.value === value), "onChange");
  await settled();
}
const plainWords = (s: string) => s.split(NBSP).join(" ").replace(/\s+/g, " ").trim();
/** Everything the screen says of a figure changed on another screen: the innermost element of each place that says it. */
function saidOfAnother(on: Screen): string[] {
  const holders = on.box.all().filter((n) => n.nodeType === 1 && n.textContent.includes(ANOTHER));
  const innermost = holders.filter((n) => !n.children.some((c) => c.textContent.includes(ANOTHER)));
  return [...new Set(innermost.map((n) => plainWords(n.textContent)))];
}
/** The one thing the screen says of it, failing in words when it says nothing or two different things. */
function theRefusal(on: Screen): string {
  const said = saidOfAnother(on);
  expect(said, "the screen does not say, in one place or the same in each, that the figure was changed on another screen").toHaveLength(1);
  return said[0];
}
/** RF-14, the screen half: the words after "You pressed" are a button this screen draws now. */
function pressedIsDrawn(on: Screen, words: string) {
  const pressed = /You pressed (.+?): press it again/.exec(words)?.[1];
  expect(pressed, `the refusal names no press: ${words}`).toBeDefined();
  const buttons = on.box.all().filter((n) => n.nodeName === "BUTTON").map((n) => plainWords(n.textContent));
  expect(buttons, `"You pressed ${pressed ?? ""}" quotes a button this screen does not draw`).toContain(pressed);
}
/** The club was asked at all: a press that never reached it proves nothing. */
function reachedTheClub(before: number) {
  expect(doors.calls, "STAGING: the press never reached the club's allowance door, so this row proves nothing").toBeGreaterThan(before);
}
/** What the line's Saved says, whole: the one place the card says a press was saved. */
function theSaved(on: Screen): string {
  const saved = on.box.all().filter((n) => n.nodeType === 1 && n.props.className === "r-saved").map((n) => plainWords(n.textContent));
  expect(saved, "the screen does not say, in one place, that the press was saved").toHaveLength(1);
  return saved[0];
}

/* The split step: a Greensomes round whose committee split is held. */
/** What A's screen was drawn with: the committee's own split, best player first. */
const COMMITTEE_SPLIT = [70, 30];
/** What another screen stores between A's draw and A's press. */
const SPLIT_ELSEWHERE = [55, 45];
/** The ruling's sentence (2), with the split the round plays now said as its Handicap split line says it. */
const splitSentence = (split: string) => `Changed to the ${split} split on another screen. You pressed Use the standard: press it again to replace it.`;
/** The round as A's screen is drawn: the committee's split, with a flat figure or none (0). */
const splitDrawn = (stageId: string, flat: number) => plain.stage.update({ where: { id: stageId }, data: { handicapAllowance: flat, allowanceWeights: COMMITTEE_SPLIT } });
/** Another screen stores this split, now ([] takes the committee's off). */
const splitStoredElsewhere = (stageId: string, allowanceWeights: number[]) => plain.stage.update({ where: { id: stageId }, data: { allowanceWeights } });
/** The committee's split the club holds, read straight from the row ([] for none: the format's own in force). */
const splitOn = async (stageId: string) => (await plain.stage.findUniqueOrThrow({ where: { id: stageId }, select: { allowanceWeights: true } })).allowanceWeights;
/** A Greensomes round on A's card, at the flat figure and split given. */
const splitSeed = (n: number, id: string, flat: number, weights: number[] = COMMITTEE_SPLIT): Seed => seedOf(n, id, "Greensomes", flat, weights);
/** The same round as the club holds it now: what the page brings when it is read again. */
async function asHeld(n: number, id: string): Promise<Seed> {
  const row = await plain.stage.findUniqueOrThrow({ where: { id }, select: { handicapAllowance: true, allowanceWeights: true } });
  return splitSeed(n, id, row.handicapAllowance, row.allowanceWeights);
}
/** The press went on to the split step: a Use the standard that never sent it proves nothing about it. */
function splitStepReached(before: number) {
  expect(doors.splitCalls, "STAGING: Use the standard never sent the split step to the club, so this row proves nothing").toBeGreaterThan(before);
}
/** The Allowance line's one-press way back, while the line is changed. */
const wayBackOffered = (on: Screen) =>
  on.box.all().filter((n) => n.nodeName === "BUTTON" && n.getAttribute("aria-label") === "Use the standard for Allowance").length > 0;
/** Recent changes' lines that name a handicap split, for the tournament. */
const splitLines = () => plain.auditLog.count({ where: { eventId: club.event, detail: { contains: "handicap split" } } });

beforeAll(async () => {
  club = await makeClub();
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await plain.$disconnect();
  }
});

beforeEach(async () => {
  doors.pending.length = 0;
  session = club.session;
  await drawn();
});

afterEach(() => {
  screen?.close();
  screen = null;
});

describe("way A: Use the standard, on the shut line, over a figure A never saw", () => {
  it("RF-1 an individual round (standard 95%): A saw 80%, B saved 90%, A presses Use the standard: refused in the button's own words, 90% kept", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await storedElsewhere(club.medal, 90);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(await heldOn(club.medal), "the standard was written over B's 90%, which A never saw").toBe(90);
    // 14.5752 x 90% = 13.1177: the field plays off 13, as B set it (at 95% it would be 14).
    expect(playsOff(await heldOn(club.medal))).toBe(13);
    const words = theRefusal(on);
    expect(words, "the refusal names a Back button Rounds & formats does not draw (ruling, table 3, row 1)").not.toMatch(/Back to/);
    expect(words).toBe("Changed to 90% on another screen. You pressed Use the standard: press it again to replace it.");
    pressedIsDrawn(on, words);
  });

  it("RF-2 Best Ball, sides drawn: A saw the committee's 80%, B stored 60%, A presses Use the standard: the same sentence at 60%", async () => {
    const on = await opens([seedOf(1, club.bestBall, "Best Ball", SAW.bestBall)]);
    await storedElsewhere(club.bestBall, 60);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(await heldOn(club.bestBall), "Use the standard took B's 60% off, which A never saw").toBe(60);
    const words = theRefusal(on);
    expect(words, "the refusal names each side's own figure, which no control on this screen says").not.toMatch(/each side's own/);
    expect(words).not.toMatch(/Back to/);
    expect(words).toBe("Changed to 60% on another screen. You pressed Use the standard: press it again to replace it.");
    pressedIsDrawn(on, words);
  });

  it("RF-3 Best Ball, sides NOT drawn: A saw 80%, B stored 60%, A presses Use the standard: the same sentence, never 85%", async () => {
    const on = await opens([seedOf(1, club.bestBallUndrawn, "Best Ball", SAW.bestBall)]);
    await storedElsewhere(club.bestBallUndrawn, 60);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(await heldOn(club.bestBallUndrawn)).toBe(60);
    const words = theRefusal(on);
    // No side is drawn, so no size is known: the format's one 85% is true of no side yet (Golf, 23 Dec).
    expect(words, "the refusal names the format's one figure, which no side drawn later need play").not.toMatch(/\b85 ?%/);
    expect(words).toBe("Changed to 60% on another screen. You pressed Use the standard: press it again to replace it.");
    pressedIsDrawn(on, words);
  });

  it("RF-4 Greensomes: A saw a flat 50%, B stored a flat 40%, A presses Use the standard: the sentence at 40%, never 'the split'", async () => {
    const on = await opens([seedOf(1, club.greensomes, "Greensomes", SAW.greensomes)]);
    await storedElsewhere(club.greensomes, 40);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(await heldOn(club.greensomes), "Use the standard took B's flat 40% off, which A never saw").toBe(40);
    const words = theRefusal(on);
    expect(words, "the refusal quotes Back to the split, a button the shut line does not draw").not.toMatch(/the split/);
    expect(words).toBe("Changed to 40% on another screen. You pressed Use the standard: press it again to replace it.");
    pressedIsDrawn(on, words);
  });
});

describe("way A where nothing is held: the standard is already in force, so the press is Saved", () => {
  it("RF-5a Best Ball: A saw 80%, B took the committee's figure off, A presses Use the standard: Saved, no refusal, nothing held", async () => {
    const on = await opens([seedOf(1, club.bestBall, "Best Ball", SAW.bestBall)]);
    await storedElsewhere(club.bestBall, 0);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(saidOfAnother(on), "a press for the standard already in force was refused (rule 4 of the earlier ruling)").toEqual([]);
    expect(plainWords(on.text())).toContain("Allowance saved.");
    expect(await heldOn(club.bestBall)).toBe(0);
  });

  it("RF-5b Greensomes: A saw a flat 50%, B took it off (the split in force), A presses Use the standard: Saved, no refusal, nothing held", async () => {
    const on = await opens([seedOf(1, club.greensomes, "Greensomes", SAW.greensomes)]);
    await storedElsewhere(club.greensomes, 0);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(saidOfAnother(on), "a press for the split already in force was refused").toEqual([]);
    expect(plainWords(on.text())).toContain("Allowance saved.");
    expect(await heldOn(club.greensomes)).toBe(0);
  });
});

describe("way A over several rounds on one press", () => {
  it("RF-6 two rounds at 80%, B saved 90% on the second, A presses Use the standard once: round 1 at the standard, round 2 kept, sentence 4", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal), seedOf(2, club.medal2, "Stroke Play", SAW.medal)]);
    await storedElsewhere(club.medal2, 90);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(await heldOn(club.medal), "round 1, which nobody else changed, was not put back to the standard").toBe(0);
    expect(await heldOn(club.medal2), "the standard was written over B's 90% on round 2").toBe(90);
    const words = theRefusal(on);
    expect(words).toBe("zz Round 2: Changed to 90% on another screen. You pressed Use the standard: press it again to replace it. zz Round 1 was changed.");
    expect(saysChangedElsewhere(words), "the screens' reader of a refusal does not know the new ending inside the several-rounds sentence").toBe(true);
    pressedIsDrawn(on, words);
  });
});

describe("ways B, C and D: the Allowance editor's own controls", () => {
  it("RF-7 the 95% radio, Save, over B's 90%: You chose 95%, without the standard's tag", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await presses(on, "Change Allowance");
    await chooses(on, "standard");
    await storedElsewhere(club.medal, 90);
    const before = doors.calls;
    await presses(on, "Save allowance");
    reachedTheClub(before);
    expect(await heldOn(club.medal)).toBe(90);
    const words = theRefusal(on);
    expect(words, "the refusal carries the option's tag, not its own words").not.toMatch(/standard/);
    expect(words).toBe("Changed to 90% on another screen. You chose 95%: choose it again to replace it.");
  });

  it("RF-8 the 100% radio, Save, over B's 90%: You chose 100%, never You typed", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await presses(on, "Change Allowance");
    await chooses(on, "100");
    await storedElsewhere(club.medal, 90);
    const before = doors.calls;
    await presses(on, "Save allowance");
    reachedTheClub(before);
    expect(await heldOn(club.medal), "100% was written over B's 90%").toBe(90);
    const words = theRefusal(on);
    expect(words, "a radio was chosen; nothing was typed").not.toMatch(/You typed/);
    expect(words).toBe("Changed to 90% on another screen. You chose 100%: choose it again to replace it.");
  });

  it("RF-9 Another figure, 95 typed (the standard), Save, over B's 90%: You typed 95%, never pressed", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await presses(on, "Change Allowance");
    await chooses(on, "other");
    await typeInto(the(on, "the percent box", (n) => n.nodeName === "INPUT" && n.props.inputMode === "numeric"), "95");
    await storedElsewhere(club.medal, 90);
    const before = doors.calls;
    await presses(on, "Save allowance");
    reachedTheClub(before);
    expect(await heldOn(club.medal), "the 95% typed was written over B's 90%").toBe(90);
    const words = theRefusal(on);
    expect(words, "a figure was typed; no button was pressed").not.toMatch(/pressed/);
    expect(words).toBe("Changed to 90% on another screen. You typed 95%: type it again to replace it.");
  });

  it("RF-10 (guard: not reachable with today's formats) two rounds whose standards differ, radio Each round's own, Save, B 90% on round 1: You chose Each round's own", async () => {
    const differ = (p: RoundsCardProps) => {
      const a = p.cards[1].allowance;
      if (a) p.cards[1] = { ...p.cards[1], allowance: { ...a, recommended: ANOTHER_STANDARD } };
      const s = p.stages[1].allowance;
      if (s) p.stages[1] = { ...p.stages[1], allowance: { ...s, recommended: ANOTHER_STANDARD } };
    };
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal), seedOf(2, club.medal2, "Stroke Play", SAW.medal)], differ);
    await presses(on, "Change Allowance");
    expect(plainWords(on.text()), "STAGING: the editor does not offer Each round's own, so this row proves nothing").toContain("Each round's own");
    await chooses(on, "standard");
    await storedElsewhere(club.medal, 90);
    const before = doors.calls;
    await presses(on, "Save allowance");
    reachedTheClub(before);
    expect(await heldOn(club.medal)).toBe(90);
    const words = theRefusal(on);
    expect(words).toBe("zz Round 1: Changed to 90% on another screen. You chose Each round's own: choose it again to replace it.");
  });
});

describe("RF-11 held is now the standard figure itself: no button to press again", () => {
  const SENTENCE_5 = "Changed to 95% on another screen. That is the standard.";
  /** The sentence, wherever the screen says it: alone in a refusal, or after the words of a save. */
  const sentenceOf = (on: Screen) => {
    const said = saidOfAnother(on);
    expect(said, "nothing on the screen says the figure was changed to the standard on another screen (ruling, rule 5)").toHaveLength(1);
    return said[0].slice(said[0].indexOf("Changed to"));
  };

  it("RF-11a A saw 80%, B typed 95% (the standard), A presses Use the standard: sentence 5, never 'press it again'", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await storedElsewhere(club.medal, 95);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(plainWords(on.text()), "the screen sends A to a Use the standard button the line no longer draws").not.toMatch(/press it again/i);
    expect(sentenceOf(on)).toBe(SENTENCE_5);
  });

  it("RF-11b A saw 80%, B typed 95% (the standard), A chooses the 95% radio and saves: sentence 5, never 'choose it again'", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await presses(on, "Change Allowance");
    await chooses(on, "standard");
    await storedElsewhere(club.medal, 95);
    const before = doors.calls;
    await presses(on, "Save allowance");
    reachedTheClub(before);
    expect(plainWords(on.text())).not.toMatch(/(press|choose) it again/i);
    expect(sentenceOf(on)).toBe(SENTENCE_5);
  });

  it("RF-11c the door's half: B typed 95% (the standard), A presses Use the standard: Saved, sentence 5 after it, 95% held", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await storedElsewhere(club.medal, 95);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(await heldOn(club.medal), "a press that asked for what is held wrote over B's 95%, or took it off").toBe(95);
    // 14.5752 x 95% = 13.8464: the field plays off 14, the standard's own figure, whichever way it is held.
    expect(playsOff(await heldOn(club.medal))).toBe(14);
    expect(theSaved(on), "the Saved does not say, after its own words, that the standard came from another screen").toBe(`Allowance saved. ${SENTENCE_5}`);
  });
});

describe("the screens either side of the refusal", () => {
  it("RF-12 after RF-1 and the page read again: the line reads 90%, Use the standard is still there with the standard beside it, its text exactly Use the standard", async () => {
    const at = (share: number) => [seedOf(1, club.medal, "Stroke Play", share)];
    const on = await opens(at(SAW.medal));
    await storedElsewhere(club.medal, 90);
    await presses(on, "Use the standard for Allowance");
    expect(await heldOn(club.medal)).toBe(90);
    // What the page's read-again brings: the round as the club now holds it.
    on.show(createElement(RoundsCard, propsOf(at(await heldOn(club.medal)))));
    await settled();
    const line = the(on, "the Allowance line", (n) => n.getAttribute("data-setup-row") === "allowance");
    const answer = line.all().find((n) => n.nodeType === 1 && n.props.className === "r-answer");
    expect(plainWords(answer?.textContent ?? ""), "the line does not read the 90% the club holds").toBe("90% of course handicap");
    const standard = line.all().find((n) => n.nodeType === 1 && n.props.className === "r-standard");
    expect(standard, "Use the standard went from a line that is still away from the standard").toBeDefined();
    const beside = standard?.children.find((n) => n.nodeName === "SPAN");
    expect(plainWords(beside?.textContent ?? "")).toBe("The standard is 95%, the recommended allowance for individual stroke play.");
    const button = saying(on, "Use the standard for Allowance");
    expect(button.getAttribute("aria-label")).toBe("Use the standard for Allowance");
    expect(plainWords(button.textContent), "the button's own words changed: one shared button, one name, no figure in it (ruling, rule 1)").toBe("Use the standard");
  });

  it("RF-13 Greensomes in the Rounds & formats editor: the Teams & pairs panel's Back to the split over B's 40%: the earlier ruling's sentence", async () => {
    const on = await opens([seedOf(1, club.greensomes, "Greensomes", SAW.greensomes)]);
    await presses(on, "Change Allowance");
    // The panel's own Change: a button that says Change and carries no line's name.
    const change = on.box.all().filter((n) => n.nodeName === "BUTTON" && plainWords(n.textContent) === "Change" && n.getAttribute("aria-label") === null);
    expect(change.length, "STAGING: the editor does not hold the Teams & pairs panel, so this row proves nothing").toBeGreaterThan(0);
    on.press(change[0]);
    await settled();
    await storedElsewhere(club.greensomes, 40);
    const before = doors.calls;
    await presses(on, "Back to the split");
    reachedTheClub(before);
    expect(await heldOn(club.greensomes), "Back to the split took B's 40% off, which A never saw").toBe(40);
    const words = theRefusal(on);
    expect(words).toBe("Changed to 40% on another screen. You pressed Back to the split: press it again to replace it.");
    pressedIsDrawn(on, words);
  });
});

describe("the split step of Use the standard: a side's round put back on its format's own split, over a split A never saw", () => {
  /** RF-15's staging, shared by RF-16 and RF-16p: A's screen at 70 / 30 and no flat figure, B's 55 / 45, A's first press refused. */
  async function refusedOverB(): Promise<Screen> {
    await splitDrawn(club.greensomes, 0);
    const on = await opens([splitSeed(1, club.greensomes, 0)]);
    await splitStoredElsewhere(club.greensomes, SPLIT_ELSEWHERE);
    const before = doors.splitCalls;
    await presses(on, "Use the standard for Allowance");
    splitStepReached(before);
    expect(await splitOn(club.greensomes), "the format's own split was put back over B's 55 / 45, which A never saw").toEqual(SPLIT_ELSEWHERE);
    return on;
  }

  it("RF-15 the committee's 70 / 30 and no flat figure: B stored 55 / 45, A presses Use the standard: refused naming the 55 / 45 split, 55 / 45 kept", async () => {
    const on = await refusedOverB();
    expect(await heldOn(club.greensomes), "a flat figure was stored where none was").toBe(0);
    const words = theRefusal(on);
    expect(words, "the refusal quotes a Back button the shut line does not draw (ruling 2: never Back to the split)").not.toMatch(/Back to/);
    expect(words, "a committee split is still held, so the line is still changed and its button still there").not.toMatch(/That is the standard/);
    expect(words, "the split was said as a flat figure: the round plays a split, as its Handicap split line says").not.toMatch(/\b\d+%/);
    expect(words).toBe(splitSentence("55 / 45"));
    pressedIsDrawn(on, words);
  });

  it("RF-16 after RF-15, the same button pressed again before the page is read again: Saved, no split held", async () => {
    const on = await refusedOverB();
    expect(theRefusal(on), "STAGING: RF-15's refusal was not said, so the press again proves nothing").toBe(splitSentence("55 / 45"));
    const again = doors.splitCalls;
    await presses(on, "Use the standard for Allowance");
    splitStepReached(again);
    expect(
      saidOfAnother(on),
      "pressed again over the 55 / 45 split the refusal named, and refused again: the card did not take the split the refusal named (changed.weights) as seen, so 'press it again to replace it' is not true until the page is read again",
    ).toEqual([]);
    expect(theSaved(on)).toBe("Allowance saved.");
    expect(await splitOn(club.greensomes), "pressed again, the round is still on B's split").toEqual([]);
    expect(await heldOn(club.greensomes), "pressed again, a flat figure was stored where A asked for the format's own split").toBe(0);
    on.show(createElement(RoundsCard, propsOf([await asHeld(1, club.greensomes)])));
    await settled();
    the(on, "the Allowance line", (n) => n.getAttribute("data-setup-row") === "allowance");
    expect(wayBackOffered(on), "read again, the line still reads changed: the round is not on its format's own split").toBe(false);
  });

  it("RF-16p after RF-15 and the page read again (the card asks for it): Use the standard still drawn; pressed again: Saved; read again, the line is the standard", async () => {
    const read = doors.readsAgain;
    const on = await refusedOverB();
    expect(doors.readsAgain, "STAGING: the card did not ask for the page again after the refusal, so the read-again here is not the card's").toBeGreaterThan(read);
    on.show(createElement(RoundsCard, propsOf([await asHeld(1, club.greensomes)])));
    await settled();
    expect(wayBackOffered(on), "B's 55 / 45 is the committee's, so the line is changed and Use the standard must still be there to press again").toBe(true);
    const again = doors.splitCalls;
    await presses(on, "Use the standard for Allowance");
    splitStepReached(again);
    expect(saidOfAnother(on), "pressed again over the 55 / 45 split the page now shows, and refused again").toEqual([]);
    expect(theSaved(on), "the Saved says more than that it was saved").toBe("Allowance saved.");
    expect(await splitOn(club.greensomes)).toEqual([]);
    expect(await heldOn(club.greensomes)).toBe(0);
    on.show(createElement(RoundsCard, propsOf([await asHeld(1, club.greensomes)])));
    await settled();
    the(on, "the Allowance line", (n) => n.getAttribute("data-setup-row") === "allowance");
    expect(wayBackOffered(on), "read again, the line still reads changed").toBe(false);
  });

  it("RF-16c (control) after RF-15's refusal named 55 / 45, a THIRD screen stores 65 / 35, A presses again before the page is read again: refused naming 65 / 35, kept", async () => {
    const on = await refusedOverB();
    expect(theRefusal(on), "STAGING: RF-15's refusal was not said, so the press again proves nothing").toBe(splitSentence("55 / 45"));
    // The third screen: after the refusal told A of 55 / 45, before A's press again. A has never seen 65 / 35.
    await splitStoredElsewhere(club.greensomes, [65, 35]);
    const again = doors.splitCalls;
    await presses(on, "Use the standard for Allowance");
    splitStepReached(again);
    expect(await splitOn(club.greensomes), "the press again was taken as leave to clear anything: the format's own split went over a 65 / 35 A never saw").toEqual([65, 35]);
    expect(await heldOn(club.greensomes)).toBe(0);
    const words = theRefusal(on);
    expect(words).toBe(splitSentence("65 / 35"));
    pressedIsDrawn(on, words);
  });

  it("RF-17 a flat 50% and the committee's 70 / 30: B stored 55 / 45, A presses Use the standard: the flat figure off, 55 / 45 kept, the same sentence and nothing added", async () => {
    await splitDrawn(club.greensomes, SAW.greensomes);
    const on = await opens([splitSeed(1, club.greensomes, SAW.greensomes)]);
    await splitStoredElsewhere(club.greensomes, SPLIT_ELSEWHERE);
    const before = doors.splitCalls;
    await presses(on, "Use the standard for Allowance");
    splitStepReached(before);
    expect(await heldOn(club.greensomes), "the flat 50% A saw was not taken off: the figure step did not run first, or did not save").toBe(0);
    expect(await splitOn(club.greensomes), "the format's own split was put back over B's 55 / 45").toEqual(SPLIT_ELSEWHERE);
    // The round plays 55 / 45 now, and the sentence says exactly that: no flat figure, nothing about the figure step's save.
    expect(theRefusal(on)).toBe(splitSentence("55 / 45"));
  });

  it("RF-18 the committee's 70 / 30, B took it off: A presses Use the standard: Allowance saved. and nothing after it; no refusal; nothing held; no Recent changes line", async () => {
    await splitDrawn(club.greensomes, 0);
    const on = await opens([splitSeed(1, club.greensomes, 0)]);
    await splitStoredElsewhere(club.greensomes, []);
    const logged = await splitLines();
    const before = doors.splitCalls;
    await presses(on, "Use the standard for Allowance");
    splitStepReached(before);
    expect(saidOfAnother(on), "a press for the split already in force was refused (rule 4, as RF-5)").toEqual([]);
    expect(theSaved(on)).toBe("Allowance saved.");
    expect(await splitOn(club.greensomes)).toEqual([]);
    expect(await heldOn(club.greensomes)).toBe(0);
    expect(await splitLines(), "a press that changed nothing put a handicap split line in Recent changes").toBe(logged);
  });

  it("RF-19 B stored 60 / 40, the format's own split typed as the committee's: the sentence with the 60 / 40 split, press it again, never That is the standard", async () => {
    await splitDrawn(club.greensomes, 0);
    const on = await opens([splitSeed(1, club.greensomes, 0)]);
    // Appendix C's greensomes split, stored as the committee's own: the line still reads changed, its button is still there.
    await splitStoredElsewhere(club.greensomes, GREENSOMES_SPLIT);
    const before = doors.splitCalls;
    await presses(on, "Use the standard for Allowance");
    splitStepReached(before);
    expect(await splitOn(club.greensomes), "B's 60 / 40 was taken off, which A never saw").toEqual(GREENSOMES_SPLIT);
    const words = theRefusal(on);
    expect(words, "the door said the format's own split stored as the committee's is the standard: it is held as the committee's").not.toMatch(/That is the standard/);
    expect(words).toMatch(/press it again/);
    expect(words).toBe(splitSentence("60 / 40"));
    pressedIsDrawn(on, words);
  });

  it("RF-20 two Greensomes rounds at 70 / 30, B stored 55 / 45 on the second, one press: round 1 on its own split, round 2 kept, the several-rounds sentence", async () => {
    await splitDrawn(club.greensomes, 0);
    await splitDrawn(club.greensomes2, 0);
    const on = await opens([splitSeed(1, club.greensomes, 0), splitSeed(2, club.greensomes2, 0)]);
    await splitStoredElsewhere(club.greensomes2, SPLIT_ELSEWHERE);
    const before = doors.splitCalls;
    await presses(on, "Use the standard for Allowance");
    splitStepReached(before);
    expect(await splitOn(club.greensomes), "round 1, which nobody else changed, was not put back on its format's own split").toEqual([]);
    expect(await splitOn(club.greensomes2), "the format's own split was put back over B's 55 / 45 on round 2").toEqual(SPLIT_ELSEWHERE);
    const words = theRefusal(on);
    expect(words).toBe(`zz Round 2: ${splitSentence("55 / 45")} zz Round 1 was changed.`);
    expect(saysChangedElsewhere(words), "the screens' reader of a refusal does not know the split sentence inside the several-rounds sentence").toBe(true);
    pressedIsDrawn(on, words);
  });
});

describe("the figure step pressed again before the page is read again: the refusal named the figure, so the person has seen it", () => {
  /** RF-1's staging, held stale: A's screen at 80%, B's 90%, A's first press refused, and the page NOT drawn again (the read-again is only counted here). */
  async function refusedAt90(): Promise<Screen> {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await storedElsewhere(club.medal, 90);
    const before = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(before);
    expect(await heldOn(club.medal), "STAGING: the first press wrote over B's 90%, so the press again proves nothing").toBe(90);
    expect(theRefusal(on), "STAGING: the first press was not refused naming 90%, so the press again proves nothing").toBe(
      "Changed to 90% on another screen. You pressed Use the standard: press it again to replace it.",
    );
    return on;
  }

  it("RF-21 refused naming 90%, A presses Use the standard again before the page is read again: Saved, the standard held (plays off 14)", async () => {
    const on = await refusedAt90();
    const again = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(again);
    expect(
      saidOfAnother(on),
      "pressed again over the 90% the refusal named, and refused again: the card did not take the figure the refusal named (changed.allowance) as seen, so 'press it again to replace it' is not true until the page is read again",
    ).toEqual([]);
    expect(theSaved(on)).toBe("Allowance saved.");
    expect(await heldOn(club.medal), "pressed again, the round still holds B's 90%: A's choice, the standard, was not stored").toBe(0);
    // The standard for individual stroke play is 95% (Appendix C): 14.5752 x 95% = 13.8464, the field plays off 14, not B's 13.
    expect(playsOff(95)).toBe(14);
    on.show(createElement(RoundsCard, propsOf([seedOf(1, club.medal, "Stroke Play", await heldOn(club.medal))])));
    await settled();
    the(on, "the Allowance line", (n) => n.getAttribute("data-setup-row") === "allowance");
    expect(wayBackOffered(on), "read again, the line still reads changed: the round is not at its standard").toBe(false);
  });

  it("RF-21c (control) refused naming 90%, a THIRD screen then stores 70%, A presses again before the page is read again: refused naming 70%, 70% kept", async () => {
    const on = await refusedAt90();
    // The third screen: after the refusal told A of 90%, before A's press again. A has never seen 70%.
    await storedElsewhere(club.medal, 70);
    const again = doors.calls;
    await presses(on, "Use the standard for Allowance");
    reachedTheClub(again);
    expect(await heldOn(club.medal), "the press again was taken as leave to write over anything: the standard went over a 70% A never saw").toBe(70);
    // 14.5752 x 70% = 10.2026: the field plays off 10, as the third screen set it.
    expect(playsOff(await heldOn(club.medal))).toBe(10);
    const words = theRefusal(on);
    expect(words).toBe("Changed to 70% on another screen. You pressed Use the standard: press it again to replace it.");
    pressedIsDrawn(on, words);
  });
});
