import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every press the screens made, door by door, in order. Each is answered yes: these rows hold what is SENT, the club's half is real rows. */
const club = vi.hoisted(() => {
  const sent: { door: string; args: unknown[] }[] = [];
  const doors = () =>
    new Proxy({} as Record<string, unknown>, {
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              sent.push({ door: key, args });
              return { ok: true };
            }
          : undefined,
    });
  return { sent, doors };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/money",
}));
vi.mock("@/components/scope-lock-focus", () => ({ SCOPE_LOCK_BANNER_ID: "scope-lock-banner", focusScopeLockBanner: () => {} })); // it watches the page
vi.mock("@/lib/bring-into-view", async (original) => ({ ...(await original<typeof import("@/lib/bring-into-view")>()), bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/app/actions/side-games", () => club.doors());
vi.mock("@/app/actions/skins", () => club.doors());
vi.mock("@/app/actions/cup", () => club.doors());
vi.mock("@/app/actions/league", () => club.doors());
vi.mock("@/app/actions/teams", () => club.doors());
vi.mock("@/app/actions/contests", () => club.doors());
vi.mock("@/app/actions/money-setup", () => club.doors());
vi.mock("@/app/actions/bet-name", () => club.doors());
vi.mock("@/app/actions/tournament", () => club.doors());

import { ContestsClient, type SideGameView } from "@/components/ContestsClient";
import { SkinsPotClient, type SkinsView } from "@/components/SkinsPotClient";
import { CupTile } from "@/components/CupTile";
import { LeagueSettings } from "@/components/LeagueSettings";
import { RoundAllowance } from "@/components/RoundAllowance";
import { DERIVED_LABEL } from "@/lib/domain/derived-games";
import { seenIn } from "./a-press-says-what-it-saw";
import { buttonSaying, byId, byIdEnding, byLabel, draw, enter, leave, pressButton, submit, typeInto, type Screen } from "./untouched-money-box-harness";

/**
 * A BOX NOBODY TYPED IN SENDS NOTHING, AND A TYPED ONE SAYS WHAT ITS PERSON SAW: THE FIVE MONEY AND SETTINGS SCREENS OF PIECE D
 * (D19-UNTOUCHED-BOX; the Principal Engineer's design, section 7; the Golf Product Lead's ruling of 22 Dec 2026, rules 1 and 2).
 * Hard cases written before the build, by the Test Engineer, not the builder.
 *
 * Two organizers, two tabs. B saves first; A's screen is either redrawn with B's figure (A's own last save brought the page back)
 * or never redrawn at all. Either way:
 *
 *   rule 1  a box or choice A never typed in is never sent, on any save of the sequence, so nothing A did not choose can undo B
 *   rule 2  a figure A did type goes with the figure A SAW when typing began (`seenIn`, the one place that reads it), in the door's
 *           own units: a stake and a buy-in in cents, points to win as a number, the allowance as a percentage
 *
 *   Money, stake box (`saveSideGame`)       SM-1 B's $15 Birdie pot redrawn, A tabs through it to type Low net: the Birdie box sends nothing
 *                                           SM-2 A types $20 in the Birdie box over the $10 it showed: the press says it saw $10
 *   Skins card, Save (`saveSkinsPot`)       SP-1 B's $10 redrawn, A presses Save with the buy-in untouched: the $5 it opened with is not sent
 *                                           SP-2 A types $8 over the $5 it showed: the press says it saw $5
 *   Cup tile, Save (`setCupSettings`)       CT-1 B's holder (Rowan) redrawn, A types 15 points to win: the holder A never chose is not sent
 *                                           CT-2 the same with A's tab never redrawn: still not sent (it would undo Rowan, or be refused for it)
 *                                           CT-3 A types 15 over the 14½ it showed: the press says it saw 14½
 *   League settings (`setLeagueSettings`)   LS-1 B's bonus 3 and play-offs 4 redrawn, A types 6 pairs: only the pairs are sent
 *                                           LS-2 A types a bonus of 1 over the 2 it showed: the press says it saw 2
 *   Allowance line (`setStageAllowance`)    RA-1 A opens Change at 100%, B's 90% is redrawn, A presses Save untouched: 100% is not sent
 *                                           RA-2 A types 75 over the 100 the box showed: the press says it saw 100
 *
 * RED on main, every row, and the first failing line is the fault: today each screen posts every figure it was drawn with, and says
 * nothing of what was seen. The controls (a box typed in IS sent, as typed; a box nobody typed in with nobody else's change sends
 * nothing already) are `an-untouched-money-or-settings-box-sends-nothing-controls.test.tsx`, green on main.
 *
 *   npx vitest run an-untouched-money-or-settings-box-sends-nothing
 */

const pressesTo = (door: string) => club.sent.filter((s) => s.door === door).map((s) => s.args);
const FIELD = [
  { id: "p1", name: "zz Perpetua Hollowell", playing: true },
  { id: "p2", name: "zz Ambrose Quennell", playing: true },
  { id: "p3", name: "zz Lettice Varrow", playing: true },
];
const game = (kind: string, cents: number): SideGameView => ({
  id: `game-${kind}`, kind, buyInCents: cents, stakeNote: "", entrantIds: FIELD.map((f) => f.id), pending: [], entryMode: "opt-in", excluded: [],
});
const money = (birdies: number, lowNet: number) => (
  <ContestsClient roundLabel="Round 1" stageId="s1" headToHead={false} contests={[]} sideGames={[game("birdies", birdies), game("low-net", lowNet)]} field={FIELD} />
);
const potView = (cents: number): SkinsView => ({
  buyInCents: cents, stakeNote: "", net: true, scope: "full", roundHoles: 18, entrantIds: FIELD.map((f) => f.id), pendingIds: [], field: FIELD,
  result: null, inDispute: false, transfers: [], nameById: Object.fromEntries(FIELD.map((f) => [f.id, f.name])), holes: [],
});
const skins = (cents: number) => <SkinsPotClient rounds={[{ stageId: "s1", label: "Round 1" }]} activeStageId="s1" view={potView(cents)} />;
const TEAMS: [{ id: string; name: string }, { id: string; name: string }] = [{ id: "larch", name: "zz Larch" }, { id: "rowan", name: "zz Rowan" }];
const cup = (points: number, holder: string) => (
  <CupTile teams={TEAMS} pointsToWin={points} holder={holder} locked={false} lockWhy={null} pending={false} run={(fn) => void fn()} />
);
const league = (bonus: number, playoffs: number) => (
  <LeagueSettings points="holes-and-match" matchBonus={bonus} pairs={4} playoffs={playoffs} absentPair="loses" canEdit locked={false} />
);
const allowance = (percent: number) => <RoundAllowance stageId="s1" info={{ allowance: percent, recommended: 95, overridden: true }} />;

/** The holder in a press of the cup tile, `undefined` when the press does not send it. The builder changes this if the door takes an object. */
const holderIn = (args: unknown[]) => args[1];
/** A league press: the object it sends. */
const leaguePress = (args: unknown[]) => (args[0] ?? {}) as Record<string, unknown>;

let screen: Screen;
beforeEach(() => {
  club.sent.length = 0;
});
afterEach(() => {
  screen?.close();
});

describe("the Money screen's stake box: money, rule 1 and rule 2", () => {
  it("SM-1 B's $15 Birdie pot is redrawn on A's screen; A tabs through the Birdie box and types Low net $7: the Birdie box sends nothing", async () => {
    screen = await draw(money(1000, 500));
    screen.show(money(1500, 500));
    const birdie = byLabel(screen, `Stake for ${DERIVED_LABEL.birdies}`);
    await enter(birdie);
    await leave(birdie);
    const lowNet = byLabel(screen, `Stake for ${DERIVED_LABEL["low-net"]}`);
    await enter(lowNet);
    await typeInto(lowNet, "7.00");
    await leave(lowNet);
    const presses = pressesTo("saveSideGame");
    expect(presses.filter((a) => a[1] === "birdies"), "the Birdie pot's box, which nobody typed in, sent the $10 it was drawn with over B's $15").toEqual([]);
    expect(presses.filter((a) => a[1] === "low-net").map((a) => a[2]), "the Low net stake A typed was not sent").toEqual([700]);
  });

  it("SM-2 A types $20 in the Birdie box over the $10 it showed: the press says A saw $10", async () => {
    screen = await draw(money(1000, 500));
    const birdie = byLabel(screen, `Stake for ${DERIVED_LABEL.birdies}`);
    await enter(birdie);
    await typeInto(birdie, "20.00");
    await leave(birdie);
    const [press] = pressesTo("saveSideGame");
    expect(press?.[2], "the $20 typed was not sent").toBe(2000);
    expect(seenIn(press ?? [], "buyInCents"), "the stake goes to the club without the $10 A saw when typing began").toBe(1000);
  });
});

describe("the skins card's Save: money, rule 1 and rule 2", () => {
  it("SP-1 B's $10 buy-in is redrawn on A's screen; A presses Save with the buy-in untouched: the $5 it opened with is not sent", async () => {
    screen = await draw(skins(500));
    screen.show(skins(1000));
    await pressButton(screen, buttonSaying(screen, "Save"));
    const stale = pressesTo("saveSkinsPot").filter((a) => (a[1] as { buyInCents?: number } | undefined)?.buyInCents === 500);
    expect(stale, "Save sent the $5 nobody typed over B's $10").toEqual([]);
  });

  it("SP-2 A types $8 over the $5 the box showed and presses Save: the press says A saw $5", async () => {
    screen = await draw(skins(500));
    const box = byIdEnding(screen, "-buyin");
    await enter(box);
    await typeInto(box, "8.00");
    await pressButton(screen, buttonSaying(screen, "Save"));
    const [press] = pressesTo("saveSkinsPot");
    expect((press?.[1] as { buyInCents?: number } | undefined)?.buyInCents, "the $8 typed was not sent").toBe(800);
    expect(seenIn(press ?? [], "buyInCents"), "the buy-in goes to the club without the $5 A saw").toBe(500);
  });
});

describe("the cup tile: points to win and the holder are two facts", () => {
  it("CT-1 B's holder (Rowan) is redrawn on A's tile; A types 15 points to win and saves: the holder A never chose is not sent", async () => {
    screen = await draw(cup(14.5, ""));
    screen.show(cup(14.5, "rowan"));
    const points = byId(screen, "cup-target");
    await enter(points);
    await typeInto(points, "15");
    await submit(screen);
    const [press] = pressesTo("setCupSettings");
    expect(press?.[0], "the 15 typed was not sent").toBe(15);
    expect(holderIn(press ?? []), "the tile sent the holder it was drawn with (nobody), which would take the cup off Rowan").toBeUndefined();
  });

  it("CT-2 the same, A's tile never redrawn after B made Rowan the holder: the holder A never chose is still not sent", async () => {
    screen = await draw(cup(14.5, ""));
    const points = byId(screen, "cup-target");
    await enter(points);
    await typeInto(points, "15");
    await submit(screen);
    const [press] = pressesTo("setCupSettings");
    expect(holderIn(press ?? []), "the holder nobody chose went with the points: stored, it undoes Rowan; judged, it refuses A's 15 for a box A never touched").toBeUndefined();
  });

  it("CT-3 A types 15 over the 14½ the tile showed: the press says A saw 14½", async () => {
    screen = await draw(cup(14.5, ""));
    const points = byId(screen, "cup-target");
    await enter(points);
    await typeInto(points, "15");
    await submit(screen);
    const [press] = pressesTo("setCupSettings");
    expect(seenIn(press ?? [], "pointsToWin"), "the points to win go to the club without the 14½ A saw").toBe(14.5);
  });
});

describe("the league's settings: one form, five facts", () => {
  it("LS-1 B's bonus of 3 and play-offs of 4 are redrawn on A's form; A types 6 pairs and saves: only the pairs are sent", async () => {
    screen = await draw(league(2, 0));
    screen.show(league(3, 4));
    const pairs = byId(screen, "league-pairs");
    await enter(pairs);
    await typeInto(pairs, "6");
    await pressButton(screen, buttonSaying(screen, "Save league settings"));
    const [press] = pressesTo("setLeagueSettings");
    const sent = leaguePress(press ?? []);
    expect(sent.pairs, "the 6 pairs typed were not sent").toBe(6);
    expect(
      Object.keys(sent).filter((k) => k !== "saw").sort(),
      "the form sent settings A never touched: the bonus of 2 and no play-offs it was drawn with go over B's 3 and 4",
    ).toEqual(["pairs"]);
  });

  it("LS-2 A types a bonus of 1 over the 2 the form showed: the press says A saw 2", async () => {
    screen = await draw(league(2, 0));
    const bonus = byId(screen, "league-bonus");
    await enter(bonus);
    await typeInto(bonus, "1");
    await pressButton(screen, buttonSaying(screen, "Save league settings"));
    const [press] = pressesTo("setLeagueSettings");
    expect(leaguePress(press ?? []).matchBonus, "the bonus typed was not sent").toBe(1);
    expect(seenIn(press ?? [], "matchBonus"), "the bonus goes to the club without the 2 A saw").toBe(2);
  });
});

describe("a round's allowance line: a handicap", () => {
  it("RA-1 A opens Change at 100%; B's 90% is redrawn; A presses Save without typing: 100% is not sent", async () => {
    screen = await draw(allowance(100));
    await pressButton(screen, buttonSaying(screen, "Change"));
    screen.show(allowance(90));
    await pressButton(screen, buttonSaying(screen, "Save"));
    const stale = pressesTo("setStageAllowance").filter((a) => a[1] === 100);
    expect(stale, "Save sent the 100% the box was opened with, which nobody typed, over B's 90%: the field plays off 15, not 13").toEqual([]);
  });

  it("RA-2 A opens Change at 100% and types 75: the press says A saw 100", async () => {
    screen = await draw(allowance(100));
    await pressButton(screen, buttonSaying(screen, "Change"));
    const box = byLabel(screen, "Handicap allowance percent");
    await enter(box);
    await typeInto(box, "75");
    await pressButton(screen, buttonSaying(screen, "Save"));
    const [press] = pressesTo("setStageAllowance");
    expect(press?.[1], "the 75 typed was not sent").toBe(75);
    expect(seenIn(press ?? [], "allowance"), "the allowance goes to the club without the 100% A saw").toBe(100);
  });
});
