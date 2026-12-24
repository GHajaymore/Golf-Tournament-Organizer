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
 * THE EDITOR'S OWN CONTROLS PRESSED AGAIN (the builder's list on 2de7a39cf; the Principal Engineer's design "piece D takes #1895's
 * final hook", 23 Dec 2026, 3). The editor stays open after its refusal; the same choice is made again (the same figure typed again)
 * and Save pressed again, the page never drawn again. Each has a control: a THIRD screen's figure after the refusal stays refused.
 *   RF-21e  RF-8's staging (100% over B's 90%), refused; 100% chosen again, Save: Saved, 100% held, off 15
 *   RF-21ec (control) the same, then a third screen stores 70%: refused "You chose 100%" naming 70%, 70% kept, off 10
 *   RF-10e  (guard, as RF-10) Each round's own over B's 90% on round 1, refused; chosen again, Save: Saved, both rounds at the standard
 *   RF-10ec (control) the same, then a third screen stores 70% on round 1: refused naming 70%, round 1 at 70%, round 2 never sent
 *   RF-21t  Another figure, 85 typed over B's 90%, refused; 85 typed again, Save: Saved, 85% held, off 12
 *   RF-21tc (control) the same, then a third screen stores 70%: refused "You typed 85%" naming 70%, 70% kept, off 10
 *   RF-22a  Use the standard, its answer lost after the club stored it; pressed again: the door is handed a list (the figure sent,
 *           then the one seen), Saved, the standard held
 *   RF-22b  the same, the press never reaching the club: the same list, Saved, the standard held
 *
 * THE CUP LINE (To win; the design's decision, section 4). After a refusal that named a figure, the hook keeps it as seen; the cup's
 * Save sends that fact only if its control was changed again; Use the standard always sends its own. A cup of its own, the teams
 * two invented flights; A's screen drawn with 16 points to win and nobody holding it.
 *   CU-1   B stored 14; Use the standard for To win refused naming 14; pressed again before the read-again: Saved, 0 held
 *   CU-1c  (control) the same, then a third screen stores 12; pressed again: refused naming 12, 12 kept
 *   CU-2   after CU-1's refusal a third screen stores 12; A changes only the holder and saves: only the holder travels, 12 kept
 *   CU-2s  the same: the 12 kept is SAID, whole: "The cup is saved. The points to win were changed to 12 points on another screen and
 *          are kept." (the Golf Product Lead's "piece D's cup line", 23 Dec 2026, 2: the door answers `said`, IN piece D)
 *   CU-2c  (control) the same with no third screen: the holder stored, 14 points kept, nothing said of them
 *   CU-3   after CU-1's refusal A types 15 and saves: 15 stored, the press said it saw 14 (one record)
 *   CU-4a  15 and the Larch holder saved, the answer lost after the club stored them; Save again: both facts travel, the door is
 *          handed a list (what was sent, then what was seen), Saved
 *   CU-4b  the same, the press never reaching the club: the same list, Saved, both stored
 *
 * THE CUP'S WORDS (the Golf Product Lead's "piece D's cup line, the refusal's control and the kept figure", 23 Dec 2026). The To win
 * refusal quotes the control pressed: Use the standard is kind `standard` ("Changed to 14 points on another screen. You pressed Use
 * the standard: press it again to replace it."), the editor's emptied box and the Team cup tile's stay "You cleared it". A yes that
 * kept a fact the press did not send says it after "The cup is saved.", one `keptSentence` per fact, points first.
 *   CU-1 / CU-1c / the staging of every refusedAt14 row: the whole sentence above (at 14; at 12 in CU-1c), never "cleared"
 *   CU-1e  (control) the editor's Points to win box emptied, Save the cup, over B's 14: "... You cleared it: clear it again to
 *          replace it."; never "pressed"
 *   CU-1t  (control) the Team cup tile's box emptied, Save, over B's 14: the same cleared sentence (the tile sends no kind)
 *   CU-2h  A saw nobody holding, B stores the Rowan team, A presses Use the standard (16 to more than half): Saved, 0 held, Rowan
 *          kept, "The cup is saved. The holder was changed to <Rowan> on another screen and is kept."
 *   CU-2hn the same, A saw Rowan holding, B takes it off: "... The holder was changed to nobody on another screen and is kept."
 *   CU-2n  the editor opened at 16 with no refusal, B stores 14, the holder alone saved: "The cup is saved. The points to win were
 *          changed to 14 points on another screen and are kept."
 *   CU-2r  CU-2's save, its answer lost after the club stored it; Save again (the rule 4 exit, nothing written): the same Saved,
 *          with the kept sentence for the 12
 *
 * Expected on 2de7a39cf (by reading, NOT run): RF-21e, RF-21ec, RF-10e, RF-10ec, RF-21t, RF-21tc, CU-1e, CU-1t green; every row
 * through refusedAt14 (CU-1, CU-1c, CU-2, CU-2s, CU-2c, CU-3) RED, on the refusal's words (cup.ts says "You cleared it" for a
 * Use the standard press); CU-2h, CU-2hn, CU-2n, CU-2r RED (the door answers no `said`); CU-4a, CU-4b, RF-22a, RF-22b RED on their
 * list half only (the old hook hands one record). After the build: all green.
 *
 * The figures: 14.5752 x 100% = 14.5752, off 15; x 85% = 12.3889, off 12; x 70% = 10.2026, off 10 (each taken of the exact
 * course handicap, rounded once).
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
 * split answered to way A; "That is the standard." on RF-19; Each round's own answered as You chose 95%), and there, SS26 to SS31,
 * the cup's words (the standard press answered "You cleared it"; the emptied box answered "You pressed"; `said` dropped on the written
 * exit; `said` dropped on the rule 4 exit; the kept sentence said when nothing moved; the holder's sentence said for the points).
 *
 *   npx vitest run --config vitest.audit.config.ts piece-d-rounds-formats-words
 */

/** Every press that reached the club, still being answered: a real door answers long after a moment has passed. */
const { doors, watching } = vi.hoisted(() => {
  const doors = {
    pending: [] as Promise<unknown>[],
    calls: 0,
    splitCalls: 0,
    cupCalls: 0,
    readsAgain: 0,
    /** The next press's answer never comes back (RF-22, CU-4): "landed", the club stored it first; "never", it never reached the club. */
    lose: null as "landed" | "never" | null,
    /** What each watched door was handed, in order: what each press sent, and what it said it saw. */
    handed: [] as { door: string; args: readonly unknown[] }[],
  };
  /** A door watched: counted, what it was handed kept, its answer waited for, and, where a row asks, its answer lost. */
  const watching =
    <A extends unknown[], R>(name: string, door: (...args: A) => Promise<R>, count: () => void) =>
    (...args: A): Promise<R> => {
      count();
      doors.handed.push({ door: name, args });
      const lose = doors.lose;
      doors.lose = null;
      // The browser's own words for a request whose answer never came.
      const lost = () => new TypeError("Failed to fetch");
      const answer: Promise<R> =
        lose === "never"
          ? Promise.reject(lost())
          : lose === "landed"
            ? door(...args).then((): never => {
                throw lost();
              })
            : door(...args);
      doors.pending.push(answer);
      return answer;
    };
  return { doors, watching };
});
vi.mock("@/app/actions/teams", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/actions/teams")>();
  return {
    ...real,
    setStageAllowance: watching("setStageAllowance", real.setStageAllowance, () => void (doors.calls += 1)),
    setStageAllowanceWeights: watching("setStageAllowanceWeights", real.setStageAllowanceWeights, () => {
      doors.calls += 1;
      doors.splitCalls += 1;
    }),
  };
});
// The cup line's door, the real one (CU-1 to CU-4): the club judges what the press says it saw.
vi.mock("@/app/actions/cup", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/actions/cup")>();
  return { ...real, setCupSettings: watching("setCupSettings", real.setCupSettings, () => void (doors.cupCalls += 1)) };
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
vi.mock("@/app/actions/rounds", otherDoors);
vi.mock("@/app/actions/tournament", otherDoors);
vi.mock("next/navigation", () => ({
  // The page read again is counted, not done: a row that needs it draws the club's rows itself (RF-16p).
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => void (doors.readsAgain += 1) }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/stages",
  redirect: () => {},
  notFound: () => {},
  // A press that fails asks these whether the throw is Next's own (press-in-words.ts); none here is.
  unstable_rethrow: () => {},
  unstable_isUnrecognizedActionError: () => false,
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
const { CupTile } = await import("@/components/CupTile");
const { draw, saying, settled, submit, the, typeInto } = await import("./untouched-money-box-harness");
const { act } = await import("./pressable");
const { saysChangedElsewhere } = await import("@/lib/domain/seen-figure");
const { FORM_MAY_NOT_HAVE_SAVED, PRESS_MAY_NOT_HAVE_SAVED } = await import("@/lib/domain/typed-box");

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
  /** The cup (CU-1 to CU-4): a tournament of its own, and its two teams, flights of the whole tournament. */
  cupEvent: string;
  larch: string;
  rowan: string;
  session: Record<string, string>;
}
let club: Club;
/** The points to win A's cup line was drawn with. */
const CUP_SAW = 16;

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
  const cupEvent = (
    await plain.event.create({
      data: {
        organizationId: org, name: `${MARK} Autumn Cup`, status: "draft", shape: "single", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-cup-${RUN}`, cupPointsToWin: CUP_SAW,
      },
    })
  ).id;
  await plain.account.create({ data: { eventId: cupEvent, email, name: `${MARK} secretary`, role: "admin" } });
  // The two teams: flights of the whole tournament (no round, not a carrier), which is what the cup's holder must be.
  const flight = async (position: number, name: string) => (await plain.group.create({ data: { eventId: cupEvent, name: `${MARK} ${name}`, position } })).id;
  const larch = await flight(0, "Larch");
  const rowan = await flight(1, "Rowan");
  return {
    event, medal, medal2, bestBall, bestBallUndrawn, greensomes, greensomes2, cupEvent, larch, rowan,
    session: { eventId: event, email, viewRole: "admin", name: `${MARK} secretary`, role: "admin", userId: user.id, accountId: "" },
  };
}

/** Every round back to what A's screens were drawn with. */
async function drawn() {
  await plain.event.update({ where: { id: club.event }, data: { status: "draft" } });
  for (const id of [club.medal, club.medal2]) await plain.stage.update({ where: { id }, data: { handicapAllowance: SAW.medal } });
  for (const id of [club.bestBall, club.bestBallUndrawn]) await plain.stage.update({ where: { id }, data: { handicapAllowance: SAW.bestBall } });
  for (const id of [club.greensomes, club.greensomes2]) await plain.stage.update({ where: { id }, data: { handicapAllowance: SAW.greensomes, allowanceWeights: [] } });
  await plain.event.update({ where: { id: club.cupEvent }, data: { status: "draft", cupPointsToWin: CUP_SAW, cupHolderGroupId: "" } });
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
  doors.handed.length = 0;
  doors.lose = null;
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

/* The editor's own controls, and the lost answer, pressed again over the stale screen. */
/** The Allowance editor's Another figure box. */
const percentBox = (on: Screen) => the(on, "the percent box", (n) => n.nodeName === "INPUT" && n.props.inputMode === "numeric");
/** What the last press of `door` was handed, as the club received it. */
function lastPress(door: string): readonly unknown[] {
  const all = doors.handed.filter((h) => h.door === door);
  expect(all.length, `STAGING: nothing was handed to ${door}, so this row proves nothing`).toBeGreaterThan(0);
  return all[all.length - 1].args;
}
/** What a press said it saw: the `saw` of the object it handed the door last. */
const sawOf = (press: unknown): unknown => (press && typeof press === "object" ? (press as { saw?: unknown }).saw : undefined);
/** RF-10's two rounds whose standards differ, as a loader would hand them if a format did differ (see the head). */
const standardsDiffer = (p: RoundsCardProps) => {
  const a = p.cards[1].allowance;
  if (a) p.cards[1] = { ...p.cards[1], allowance: { ...a, recommended: ANOTHER_STANDARD } };
  const s = p.stages[1].allowance;
  if (s) p.stages[1] = { ...p.stages[1], allowance: { ...s, recommended: ANOTHER_STANDARD } };
};
/** The editor opened, a choice made (and a figure typed, for Another figure), B stores 90% on round 1, Save: refused in `words`. */
async function savedOverB(on: Screen, value: string, typed: string | null, words: string) {
  await presses(on, "Change Allowance");
  await chooses(on, value);
  if (typed !== null) await typeInto(percentBox(on), typed);
  await storedElsewhere(club.medal, 90);
  const before = doors.calls;
  await presses(on, "Save allowance");
  reachedTheClub(before);
  expect(await heldOn(club.medal), "STAGING: the first Save wrote over B's 90%, so the press again proves nothing").toBe(90);
  expect(theRefusal(on), "STAGING: the first Save was not refused naming 90%, so the press again proves nothing").toBe(words);
}
/** The same choice made again (and the same figure typed again), and Save pressed again, the page never drawn again. */
async function savesAgain(on: Screen, value: string, typed: string | null) {
  await chooses(on, value);
  if (typed !== null) await typeInto(percentBox(on), typed);
  const again = doors.calls;
  await presses(on, "Save allowance");
  reachedTheClub(again);
}
const REFUSED_PRESS_AGAIN = "pressed again over the figure the refusal named, and refused again: 'choose it again to replace it' is not true until the page is read again";

describe("the editor's own controls pressed again before the page is read again: the refusal named the figure, so the person has seen it", () => {
  it("RF-21e refused naming 90%, A chooses 100% again and saves before the page is read again: Saved, 100% held (plays off 15)", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await savedOverB(on, "100", null, "Changed to 90% on another screen. You chose 100%: choose it again to replace it.");
    await savesAgain(on, "100", null);
    expect(saidOfAnother(on), REFUSED_PRESS_AGAIN).toEqual([]);
    expect(theSaved(on)).toBe("Allowance saved.");
    expect(await heldOn(club.medal), "chosen again, the round still holds B's 90%: A's 100% was not stored").toBe(100);
    // 14.5752 x 100% = 14.5752: the field plays off 15 (B's 90% gave 13).
    expect(playsOff(await heldOn(club.medal))).toBe(15);
  });

  it("RF-21ec (control) refused naming 90%, a THIRD screen then stores 70%, A chooses 100% again and saves: refused naming 70%, 70% kept", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await savedOverB(on, "100", null, "Changed to 90% on another screen. You chose 100%: choose it again to replace it.");
    // The third screen: after the refusal told A of 90%, before A's Save again. A has never seen 70%.
    await storedElsewhere(club.medal, 70);
    await savesAgain(on, "100", null);
    expect(await heldOn(club.medal), "the Save again was taken as leave to write over anything: 100% went over a 70% A never saw").toBe(70);
    // 14.5752 x 70% = 10.2026: the field plays off 10, as the third screen set it.
    expect(playsOff(await heldOn(club.medal))).toBe(10);
    expect(theRefusal(on)).toBe("Changed to 70% on another screen. You chose 100%: choose it again to replace it.");
  });

  it("RF-10e (guard, as RF-10) refused naming 90% on round 1, A chooses Each round's own again and saves: Saved, both rounds at their standard", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal), seedOf(2, club.medal2, "Stroke Play", SAW.medal)], standardsDiffer);
    // The staging refusal's own words say the editor offered Each round's own and that it was the choice sent.
    await savedOverB(on, "standard", null, "zz Round 1: Changed to 90% on another screen. You chose Each round's own: choose it again to replace it.");
    await savesAgain(on, "standard", null);
    expect(saidOfAnother(on), REFUSED_PRESS_AGAIN).toEqual([]);
    expect(theSaved(on)).toBe("Allowance saved.");
    expect(await heldOn(club.medal), "chosen again, round 1 still holds B's 90%").toBe(0);
    expect(await heldOn(club.medal2), "round 2, which nobody else changed, was not put back to its standard").toBe(0);
  });

  it("RF-10ec (control) refused naming 90% on round 1, a THIRD screen stores 70% there, Each round's own chosen again: refused naming 70%, round 2 never sent", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal), seedOf(2, club.medal2, "Stroke Play", SAW.medal)], standardsDiffer);
    await savedOverB(on, "standard", null, "zz Round 1: Changed to 90% on another screen. You chose Each round's own: choose it again to replace it.");
    await storedElsewhere(club.medal, 70);
    await savesAgain(on, "standard", null);
    expect(await heldOn(club.medal), "the standard went over a 70% A never saw").toBe(70);
    expect(await heldOn(club.medal2), "round 2 was changed though the press stopped at round 1's refusal").toBe(SAW.medal);
    expect(theRefusal(on)).toBe("zz Round 1: Changed to 70% on another screen. You chose Each round's own: choose it again to replace it.");
  });

  it("RF-21t refused naming 90% over the 85 A typed, A types 85 again and saves before the page is read again: Saved, 85% held (plays off 12)", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await savedOverB(on, "other", "85", "Changed to 90% on another screen. You typed 85%: type it again to replace it.");
    await savesAgain(on, "other", "85");
    expect(saidOfAnother(on), "typed again over the figure the refusal named, and refused again: 'type it again to replace it' is not true until the page is read again").toEqual([]);
    expect(theSaved(on)).toBe("Allowance saved.");
    expect(await heldOn(club.medal), "typed again, the round still holds B's 90%").toBe(85);
    // 14.5752 x 85% = 12.3889: the field plays off 12.
    expect(playsOff(await heldOn(club.medal))).toBe(12);
  });

  it("RF-21tc (control) refused naming 90%, a THIRD screen then stores 70%, A types 85 again and saves: refused naming 70%, 70% kept", async () => {
    const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
    await savedOverB(on, "other", "85", "Changed to 90% on another screen. You typed 85%: type it again to replace it.");
    await storedElsewhere(club.medal, 70);
    await savesAgain(on, "other", "85");
    expect(await heldOn(club.medal), "the 85% typed again went over a 70% A never saw").toBe(70);
    expect(playsOff(await heldOn(club.medal))).toBe(10);
    expect(theRefusal(on)).toBe("Changed to 70% on another screen. You typed 85%: type it again to replace it.");
  });
});

describe("Use the standard, its answer lost, pressed again (RF-22): the press is the person's own whichever figure the club holds", () => {
  for (const [row, how] of [
    ["RF-22a", "landed"],
    ["RF-22b", "never"],
  ] as const) {
    it(`${row} the answer lost ${how === "landed" ? "after the club stored the standard" : "before the press reached the club"}; pressed again: the door is handed a list, Saved, the standard held`, async () => {
      const on = await opens([seedOf(1, club.medal, "Stroke Play", SAW.medal)]);
      doors.lose = how;
      const before = doors.calls;
      await presses(on, "Use the standard for Allowance");
      reachedTheClub(before);
      expect(plainWords(on.text()), "STAGING: the lost answer was not said as one that may have gone through").toContain(PRESS_MAY_NOT_HAVE_SAVED);
      expect(await heldOn(club.medal), "STAGING: the lost press did not leave the club as this row says").toBe(how === "landed" ? 0 : SAW.medal);
      const again = doors.calls;
      await presses(on, "Use the standard for Allowance");
      reachedTheClub(again);
      const press = lastPress("setStageAllowance");
      expect(press[1], "pressed again, the press did not send the standard (0) again").toBe(0);
      // After a lost answer the club may hold either: what was sent (0), newest first, then what the line showed (80).
      expect(sawOf(press[3]), "the press again says only one figure seen, so a press of the person's own can be refused as another screen's").toEqual([{ allowance: 0 }, { allowance: SAW.medal }]);
      expect(saidOfAnother(on), "the person's own lost press was refused as another screen's").toEqual([]);
      expect(theSaved(on)).toBe("Allowance saved.");
      expect(await heldOn(club.medal)).toBe(0);
    });
  }
});

/* The cup line (To win). */
/** A's card for the cup: one session, the cup drawn with the points to win and the holder given. */
const SESSION_SEED = (): Seed => round(1, { id: `${MARK}-session-1`, type: "Team Session", format: "Four-Ball", label: "zz Session 1" });
const cupOn = (pointsToWin: number, holder = "") => (p: RoundsCardProps) => {
  p.unit = "Session";
  p.cup = { teams: [{ id: club.larch, name: `${MARK} Larch` }, { id: club.rowan, name: `${MARK} Rowan` }], pointsToWin, holder };
};
/** Another screen stores how the cup is decided, now. */
const cupStoredElsewhere = (data: { cupPointsToWin?: number; cupHolderGroupId?: string }) => plain.event.update({ where: { id: club.cupEvent }, data });
/** What the club holds of the cup, read straight from the row. */
async function cupHeld(): Promise<{ points: number; holder: string }> {
  const row = await plain.event.findUniqueOrThrow({ where: { id: club.cupEvent }, select: { cupPointsToWin: true, cupHolderGroupId: true } });
  return { points: row.cupPointsToWin, holder: row.cupHolderGroupId };
}
function cupReached(before: number) {
  expect(doors.cupCalls, "STAGING: the press never reached the club's cup door, so this row proves nothing").toBeGreaterThan(before);
}
const pointsBox = (on: Screen) => the(on, "the points to win box", (n) => n.nodeName === "INPUT" && n.props.placeholder === "More than half");
const holderBox = (on: Screen) => the(on, "the holder list", (n) => n.nodeName === "SELECT" && n.children.some((c) => c.props.value === club.larch));
const STANDARD_FOR_TO_WIN = "Use the standard for To win";
/** The cup's words, exactly as the Golf Product Lead wrote them ("piece D's cup line", 23 Dec 2026, 1 and 2). */
const CUP_SAVED = "The cup is saved.";
/** Use the standard for To win refused: it quotes the button pressed (kind `standard`, 0 points sent). */
const cupPressedOver = (points: number) => `Changed to ${points} points on another screen. You pressed Use the standard: press it again to replace it.`;
/** The editor's Points to win box, or the Team cup tile's, emptied and saved: she did empty a box. */
const cupClearedOver = (points: number) => `Changed to ${points} points on another screen. You cleared it: clear it again to replace it.`;
/** A yes that kept the points another screen changed, which the press did not send. */
const pointsKept = (points: number) => `The points to win were changed to ${points} points on another screen and are kept.`;
/** A yes that kept the holder another screen changed: the team's name as the club holds it, or nobody. */
const holderKept = (now: string) => `The holder was changed to ${now} on another screen and is kept.`;
/** The Rowan team's name, as the club holds it (the holder's kept sentence names it). */
const ROWAN = `${MARK} Rowan`;
/** The cup's Saved, whole; a kept sentence is information, never a refusal: no "Look again", no "You ...". */
function cupSavedSays(on: Screen, words: string) {
  const saved = theSaved(on);
  expect(saved).toBe(words);
  expect(saysChangedElsewhere(saved), "the kept sentence is read as a refusal, so the line would stay open").toBe(false);
}
/** Recent changes' lines for the cup's settings: a press that wrote adds one, the rule 4 exit none. */
const cupLines = () => plain.auditLog.count({ where: { eventId: club.cupEvent, action: "cup.settings" } });

describe("the cup line: after a refusal named a figure, it is the one seen, and only a control changed since sends its fact", () => {
  beforeEach(() => {
    session = { ...club.session, eventId: club.cupEvent };
  });

  /** A's cup line at 16 points, B's 14, A's Use the standard refused naming 14, and the page NOT drawn again. */
  async function refusedAt14(): Promise<Screen> {
    const on = await opens([SESSION_SEED()], cupOn(CUP_SAW));
    await cupStoredElsewhere({ cupPointsToWin: 14 });
    const before = doors.cupCalls;
    await presses(on, STANDARD_FOR_TO_WIN);
    cupReached(before);
    expect((await cupHeld()).points, "STAGING: Use the standard wrote over B's 14, so the press again proves nothing").toBe(14);
    const words = theRefusal(on);
    expect(words, "STAGING: the first press was not refused naming 14 points, so the press again proves nothing").toContain("Changed to 14 points on another screen.");
    // Golf, "piece D's cup line", 1: Use the standard sent 0 points, and no box was cleared.
    expect(words, "the To win refusal says a box was cleared, but A pressed Use the standard").not.toContain("cleared");
    expect(words, "the To win refusal does not quote the button pressed, in the ruling's words").toBe(cupPressedOver(14));
    pressedIsDrawn(on, words);
    return on;
  }
  /** The cup line opened after the refusal, as the person opens it. */
  const opensTheCup = (on: Screen) => presses(on, "Change To win");

  it("CU-1 refused naming 14 points, A presses Use the standard again before the page is read again: Saved, more than half the points held", async () => {
    const on = await refusedAt14();
    const again = doors.cupCalls;
    await presses(on, STANDARD_FOR_TO_WIN);
    cupReached(again);
    expect(
      saidOfAnother(on),
      "pressed again over the 14 points the refusal named, and refused again: the card forgot the figure named, so the press again said it saw the page's 16",
    ).toEqual([]);
    expect(theSaved(on)).toBe("The cup is saved.");
    expect(await cupHeld(), "pressed again, the cup still holds B's 14").toEqual({ points: 0, holder: "" });
    const press = lastPress("setCupSettings");
    expect(press[0], "Use the standard did not send its own fact").toBe(0);
    expect(press[1], "Use the standard sent the holder, which it does not change").toBeUndefined();
    expect((sawOf(press[2]) as Record<string, unknown> | undefined)?.pointsToWin, "the press again did not say it saw the 14 the refusal named").toBe(14);
    on.show(createElement(RoundsCard, propsOf([SESSION_SEED()], cupOn((await cupHeld()).points))));
    await settled();
    the(on, "the To win line", (n) => n.getAttribute("data-setup-row") === "to-win");
    expect(on.box.all().some((n) => n.nodeName === "BUTTON" && n.getAttribute("aria-label") === STANDARD_FOR_TO_WIN), "read again, the line still reads changed").toBe(false);
  });

  it("CU-1c (control) refused naming 14, a THIRD screen then stores 12, A presses again: refused naming 12, 12 kept", async () => {
    const on = await refusedAt14();
    // The third screen: after the refusal told A of 14, before A's press again. A has never seen 12.
    await cupStoredElsewhere({ cupPointsToWin: 12 });
    const again = doors.cupCalls;
    await presses(on, STANDARD_FOR_TO_WIN);
    cupReached(again);
    expect((await cupHeld()).points, "the press again was taken as leave to write over anything: more than half went over a 12 A never saw").toBe(12);
    const words = theRefusal(on);
    expect(words).toContain("Changed to 12 points on another screen.");
    expect(words, "the refusal names the 14 A has already been told of, not the 12 the club holds").not.toContain("14");
    expect(words, "the press again is answered as a box cleared, but A pressed Use the standard").not.toContain("cleared");
    expect(words).toBe(cupPressedOver(12));
    pressedIsDrawn(on, words);
  });

  it("CU-2 after the refusal a THIRD screen stores 12, A changes only the holder and saves: only the holder travels, 12 kept", async () => {
    const on = await refusedAt14();
    await cupStoredElsewhere({ cupPointsToWin: 12 });
    await opensTheCup(on);
    await typeInto(holderBox(on), club.larch);
    await settled();
    const before = doors.cupCalls;
    await presses(on, "Save the cup");
    cupReached(before);
    const press = lastPress("setCupSettings");
    expect(press[0], "the points, put back by the refusal and not touched since, were sent as if typed").toBeUndefined();
    expect(press[1], "the holder chosen was not sent").toBe(club.larch);
    expect(await cupHeld(), "the holder A chose was not stored, or the third screen's 12 was written over").toEqual({ points: 12, holder: club.larch });
    expect(theSaved(on), "a Save of the holder alone was refused over points A did not touch").toMatch(/^The cup is saved\./);
  });

  it("CU-2s the same: the third screen's 12 kept is said after the Saved, its subject named (Golf, piece D's cup line, 2)", async () => {
    const on = await refusedAt14();
    await cupStoredElsewhere({ cupPointsToWin: 12 });
    await opensTheCup(on);
    await typeInto(holderBox(on), club.larch);
    await settled();
    const before = doors.cupCalls;
    await presses(on, "Save the cup");
    cupReached(before);
    expect(await cupHeld(), "STAGING: CU-2's save did not store the holder alone").toEqual({ points: 12, holder: club.larch });
    expect(theSaved(on), "the points another screen changed after the refusal are kept, and the Saved does not say so in the ruling's words").toBe(
      "The cup is saved. The points to win were changed to 12 points on another screen and are kept.",
    );
    expect(saysChangedElsewhere(theSaved(on)), "the kept sentence is read as a refusal, so the line would stay open").toBe(false);
  });

  it("CU-2c (control) after the refusal, no third screen, A changes only the holder and saves: the holder stored, 14 kept, nothing said of the points", async () => {
    const on = await refusedAt14();
    await opensTheCup(on);
    await typeInto(holderBox(on), club.larch);
    await settled();
    const before = doors.cupCalls;
    await presses(on, "Save the cup");
    cupReached(before);
    expect(lastPress("setCupSettings")[0], "the points, put back by the refusal and not touched since, were sent as if typed").toBeUndefined();
    expect(await cupHeld()).toEqual({ points: 14, holder: club.larch });
    expect(theSaved(on), "the Save says something of points nobody changed since A was told of them").toBe("The cup is saved.");
  });

  it("CU-3 after the refusal named 14, A types 15 and saves: 15 stored, the press said it saw 14", async () => {
    const on = await refusedAt14();
    await opensTheCup(on);
    expect(pointsBox(on).props.value, "STAGING: the refusal did not put the points box back to the 14 it named").toBe("14");
    await typeInto(pointsBox(on), "15");
    await settled();
    const before = doors.cupCalls;
    await presses(on, "Save the cup");
    cupReached(before);
    expect(saidOfAnother(on), "15, typed over the 14 the refusal named, was refused as typed over a figure A never saw").toEqual([]);
    expect(theSaved(on)).toBe("The cup is saved.");
    expect(await cupHeld(), "the 15 typed was not stored").toEqual({ points: 15, holder: "" });
    const press = lastPress("setCupSettings");
    expect(press[0]).toBe(15);
    expect(press[1], "the holder, never touched, was sent").toBeUndefined();
    const saw = sawOf(press[2]);
    expect(Array.isArray(saw), "a press with no lost answer behind it says one record of what it saw").toBe(false);
    expect((saw as Record<string, unknown> | undefined)?.pointsToWin, "the press did not say it saw the 14 the refusal named").toBe(14);
  });

  for (const [row, how] of [
    ["CU-4a", "landed"],
    ["CU-4b", "never"],
  ] as const) {
    it(`${row} 15 and the Larch holder saved, the answer lost ${how === "landed" ? "after the club stored them" : "before the press reached the club"}; Save again: both facts travel, the door is handed a list, Saved`, async () => {
      const on = await opens([SESSION_SEED()], cupOn(CUP_SAW));
      await opensTheCup(on);
      await typeInto(pointsBox(on), "15");
      await typeInto(holderBox(on), club.larch);
      await settled();
      doors.lose = how;
      const before = doors.cupCalls;
      await presses(on, "Save the cup");
      cupReached(before);
      expect(plainWords(on.text()), "STAGING: the lost answer was not said as one that may have gone through").toContain(FORM_MAY_NOT_HAVE_SAVED);
      expect(await cupHeld(), "STAGING: the lost press did not leave the club as this row says").toEqual(how === "landed" ? { points: 15, holder: club.larch } : { points: CUP_SAW, holder: "" });
      const again = doors.cupCalls;
      await presses(on, "Save the cup");
      cupReached(again);
      const press = lastPress("setCupSettings");
      expect([press[0], press[1]], "Save again did not send both facts, which are still owed").toEqual([15, club.larch]);
      // The club may hold either: what was sent, newest first, then what the line showed (16 points, nobody holding it).
      expect(sawOf(press[2]), "Save again says only one record seen, so the person's own lost save can be refused as another screen's").toEqual([
        { pointsToWin: 15, holderGroupId: club.larch },
        { pointsToWin: CUP_SAW, holderGroupId: "" },
      ]);
      expect(saidOfAnother(on), "the person's own lost save was refused as another screen's").toEqual([]);
      expect(theSaved(on)).toBe("The cup is saved.");
      expect(await cupHeld()).toEqual({ points: 15, holder: club.larch });
    });
  }

  /* The cup's words (Golf, "piece D's cup line", 23 Dec 2026): the refusal's control, and what a yes kept. */
  it("CU-1e (control) the editor's Points to win box emptied, Save the cup, over B's 14: refused 'You cleared it', never 'pressed'", async () => {
    const on = await opens([SESSION_SEED()], cupOn(CUP_SAW));
    await opensTheCup(on);
    expect(pointsBox(on).props.value, "STAGING: the editor did not open at the 16 points A's line was drawn with").toBe(String(CUP_SAW));
    await typeInto(pointsBox(on), "");
    await settled();
    await cupStoredElsewhere({ cupPointsToWin: 14 });
    const before = doors.cupCalls;
    await presses(on, "Save the cup");
    cupReached(before);
    expect(lastPress("setCupSettings")[0], "STAGING: the emptied box did not send more than half the points (0)").toBe(0);
    expect((await cupHeld()).points, "more than half went over B's 14, which A never saw").toBe(14);
    const words = theRefusal(on);
    // She did empty a box, and it is back at 14 to empty again: the cleared sentence stays true (ruling, 1, the table's second row).
    expect(words, "the emptied box is answered as Use the standard, a button the open editor does not draw").not.toContain("pressed");
    expect(words).toBe(cupClearedOver(14));
  });

  it("CU-1t (control) the Team cup tile's box emptied, Save, over B's 14: refused 'You cleared it' (the tile sends no kind)", async () => {
    screen = await draw(
      createElement(CupTile, {
        teams: [{ id: club.larch, name: `${MARK} Larch` }, { id: club.rowan, name: ROWAN }],
        pointsToWin: CUP_SAW,
        holder: "",
        locked: false,
        lockWhy: null,
        pending: false,
        run: (fn) => void fn(),
      }),
    );
    const on = screen;
    const box = the(on, "the tile's points to win box", (n) => n.nodeName === "INPUT" && n.getAttribute("id") === "cup-target");
    expect(box.props.value, "STAGING: the tile did not open at 16 points").toBe(String(CUP_SAW));
    await typeInto(box, "");
    await cupStoredElsewhere({ cupPointsToWin: 14 });
    const before = doors.cupCalls;
    await submit(on);
    await theClubAnswers();
    cupReached(before);
    expect(lastPress("setCupSettings")[0], "STAGING: the tile's emptied box did not send more than half the points (0)").toBe(0);
    expect((await cupHeld()).points, "more than half went over B's 14, which A never saw").toBe(14);
    const words = theRefusal(on);
    expect(words, "the tile, which draws no Use the standard, is answered as if it were pressed").not.toContain("pressed");
    expect(words).toBe(cupClearedOver(14));
  });

  // Who holds the cup, by tag: the club's rows are made in beforeAll, after this table is read.
  const holderId = (who: "rowan" | "nobody") => (who === "rowan" ? club.rowan : "");
  for (const [row, saw, now, kept] of [
    ["CU-2h", "nobody", "rowan", ROWAN],
    ["CU-2hn", "rowan", "nobody", "nobody"],
  ] as const) {
    it(`${row} A saw ${saw} holding, B stores ${now}, A presses Use the standard (16 to more than half): Saved, 0 held, the holder kept and said`, async () => {
      const [sawHolder, nowHolder] = [holderId(saw), holderId(now)];
      await cupStoredElsewhere({ cupHolderGroupId: sawHolder });
      const on = await opens([SESSION_SEED()], cupOn(CUP_SAW, sawHolder));
      await cupStoredElsewhere({ cupHolderGroupId: nowHolder });
      const before = doors.cupCalls;
      await presses(on, STANDARD_FOR_TO_WIN);
      cupReached(before);
      const press = lastPress("setCupSettings");
      expect(press[0], "Use the standard did not send its own fact").toBe(0);
      expect(press[1], "Use the standard sent the holder, which it does not change").toBeUndefined();
      expect(await cupHeld(), "the points were not put back to more than half, or the holder another screen chose was undone").toEqual({ points: 0, holder: nowHolder });
      expect(saidOfAnother(on).filter((w) => !w.startsWith(CUP_SAVED)), "a press of the points alone was refused over the holder it does not send").toEqual([]);
      cupSavedSays(on, `${CUP_SAVED} ${holderKept(kept)}`);
    });
  }

  it("CU-2n the editor opened at 16 with no refusal, B stores 14, A saves the holder alone: Saved, 14 kept and said", async () => {
    const on = await opens([SESSION_SEED()], cupOn(CUP_SAW));
    await opensTheCup(on);
    await typeInto(holderBox(on), club.larch);
    await settled();
    await cupStoredElsewhere({ cupPointsToWin: 14 });
    const before = doors.cupCalls;
    await presses(on, "Save the cup");
    cupReached(before);
    expect(lastPress("setCupSettings")[0], "the points box, never touched, was sent").toBeUndefined();
    expect(await cupHeld(), "the holder A chose was not stored, or B's 14 was written over").toEqual({ points: 14, holder: club.larch });
    cupSavedSays(on, `${CUP_SAVED} ${pointsKept(14)}`);
  });

  it("CU-2r CU-2's save, its answer lost after the club stored it; Save again (the rule 4 exit, nothing written): the same Saved, the 12 said kept", async () => {
    const on = await refusedAt14();
    await cupStoredElsewhere({ cupPointsToWin: 12 });
    await opensTheCup(on);
    await typeInto(holderBox(on), club.larch);
    await settled();
    doors.lose = "landed";
    const before = doors.cupCalls;
    await presses(on, "Save the cup");
    cupReached(before);
    expect(plainWords(on.text()), "STAGING: the lost answer was not said as one that may have gone through").toContain(FORM_MAY_NOT_HAVE_SAVED);
    expect(await cupHeld(), "STAGING: the lost save did not store the holder alone").toEqual({ points: 12, holder: club.larch });
    const written = await cupLines();
    const again = doors.cupCalls;
    await presses(on, "Save the cup");
    cupReached(again);
    expect(await cupLines(), "STAGING: the Save again wrote, so it never reached the rule 4 exit (the club holds Larch already)").toBe(written);
    expect(await cupHeld()).toEqual({ points: 12, holder: club.larch });
    expect(saidOfAnother(on).filter((w) => !w.startsWith(CUP_SAVED)), "the person's own lost save was refused as another screen's").toEqual([]);
    cupSavedSays(on, "The cup is saved. The points to win were changed to 12 points on another screen and are kept.");
  });
});
