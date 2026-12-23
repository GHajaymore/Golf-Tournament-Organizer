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
 *   RF-11  A saw 80%, B typed 95% (the standard), A presses Use the standard / the 95% radio: "Changed to 95% on another screen. That
 *          is the standard."; never "press it again". Whether the door refuses or saves is NOT ruled: `it.todo` RED on 3b388da95
 *   RF-12  after RF-1, the page read again: the line reads 90%, `Use the standard for Allowance` still there, "The standard is 95%"
 *          beside it, the button's text exactly "Use the standard"                                          (control) green
 *   RF-13  Greensomes opened in the Rounds & formats editor, the Teams & pairs panel's Back to the split pressed over B's 40%: the
 *          earlier ruling's sentence, unchanged                                                              (control) green
 *   RF-14  (the screen half; the source half is `piece-d-rounds-formats-words-guard.test.ts`): every "You pressed X" in RF-1 to RF-6
 *          and RF-13 quotes a button the screen draws at that moment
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
 * text; "You typed 100%" left on the 100% radio; "press it again" left on sentence 5).
 *
 *   npx vitest run --config vitest.audit.config.ts piece-d-rounds-formats-words
 */

/** Every press that reached the club, still being answered: a real door answers long after a moment has passed. */
const doors = vi.hoisted(() => ({ pending: [] as Promise<unknown>[], calls: 0 }));
vi.mock("@/app/actions/teams", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/actions/teams")>();
  const watched =
    <A extends unknown[], R>(door: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> => {
      doors.calls += 1;
      const answer = door(...args);
      doors.pending.push(answer);
      return answer;
    };
  return { ...real, setStageAllowance: watched(real.setStageAllowance), setStageAllowanceWeights: watched(real.setStageAllowanceWeights) };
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
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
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
    event, medal, medal2, bestBall, bestBallUndrawn, greensomes,
    session: { eventId: event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" },
  };
}

/** Every round back to what A's screens were drawn with. */
async function drawn() {
  await plain.event.update({ where: { id: club.event }, data: { status: "draft" } });
  for (const id of [club.medal, club.medal2]) await plain.stage.update({ where: { id }, data: { handicapAllowance: SAW.medal } });
  for (const id of [club.bestBall, club.bestBallUndrawn]) await plain.stage.update({ where: { id }, data: { handicapAllowance: SAW.bestBall } });
  await plain.stage.update({ where: { id: club.greensomes }, data: { handicapAllowance: SAW.greensomes, allowanceWeights: [] } });
}

/** Another screen stores this figure, now, after A's screen was drawn and before A's press. */
const storedElsewhere = (stageId: string, handicapAllowance: number) => plain.stage.update({ where: { id: stageId }, data: { handicapAllowance } });
/** What the club holds of the round's committee figure, read straight from the row (0 for none). */
const heldOn = async (stageId: string) => (await plain.stage.findUniqueOrThrow({ where: { id: stageId }, select: { handicapAllowance: true } })).handicapAllowance;

/** A round on A's card, by its real id, at the committee figure A saw. */
const seedOf = (n: number, id: string, format: string, share: number): Seed =>
  round(n, { id, label: `zz Round ${n}`, format, share, countBest: format === "Best Ball" ? 1 : 0 });

/** The card as the page hands it: a Greensomes round's panel is given its split, as its loader gives it (`roundSplitShares`). */
function propsOf(seeds: readonly Seed[], patch?: (p: RoundsCardProps) => void): RoundsCardProps {
  const p = roundsProps(seeds);
  seeds.forEach((s, i) => {
    if (s.format !== "Greensomes") return;
    const view = p.stages[i].teamScoring;
    if (view) p.stages[i] = { ...p.stages[i], teamScoring: { ...view, shares: GREENSOMES_SPLIT } };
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

  it("RF-10 two rounds whose standards differ, radio Each round's own, Save, B 90% on round 1: You chose Each round's own", async () => {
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

  it.todo(
    "RF-11 (OPEN, the ruling's rule 5): does the door REFUSE (ok false, `changed` 95, nothing written) or SAVE (ok true, nothing written) when B's figure is the standard itself? The Principal Engineer establishes it; then this row asserts the answer, that 95% stays held, and that `saysChangedElsewhere` knows the ending if the screen relies on it",
  );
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
