import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every press the screens made, door by door, in order. Each is answered yes. */
const club = vi.hoisted(() => {
  const sent: { door: string; args: unknown[] }[] = [];
  const doors = () =>
    new Proxy({} as Record<string, unknown>, {
      has: () => true,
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
  redirect: () => {},
  notFound: () => {},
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
// Rounds & formats (`RoundsCard`) presses these too, and reads nothing from the database here.
vi.mock("@/app/actions/attendance", () => club.doors());
vi.mock("@/app/actions/committee-figure", () => club.doors());
vi.mock("@/app/actions/courses", () => club.doors());
vi.mock("@/app/actions/rounds", () => club.doors());
vi.mock("@/lib/db", () => ({ prisma: {} }));
// A plain link: `next/link` watches the window, and there is none here.
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { ContestsClient, type SideGameView } from "@/components/ContestsClient";
import { SkinsPotClient, type SkinsView } from "@/components/SkinsPotClient";
import { CupTile } from "@/components/CupTile";
import { LeagueSettings } from "@/components/LeagueSettings";
import { RoundAllowance } from "@/components/RoundAllowance";
import { RoundTeamScoring } from "@/components/RoundTeamScoring";
import { RoundsCard, type CupSettingsView } from "@/components/rounds/RoundsCard";
import { round, roundsProps, stagesOf } from "./rounds-card-fixture";
import { DERIVED_LABEL } from "@/lib/domain/derived-games";
import { buttonSaying, byId, byIdEnding, byLabel, draw, enter, leave, pressButton, saying, submit, the, typeInto, type Screen } from "./untouched-money-box-harness";

/**
 * THE CONTROLS FOR THE FIVE MONEY AND SETTINGS SCREENS OF PIECE D (D19-UNTOUCHED-BOX): what the cure must keep doing. GREEN on main,
 * every row, and green after the cure. The red rows are `an-untouched-money-or-settings-box-sends-nothing.test.tsx`; its head says
 * what is held. Here: the box A DID type is sent, as typed, in the door's own units; and a box nobody typed in, with nobody else's
 * change, sends nothing (it never did). These are also where the planted faults land (`qa-breaks-untouched-box-d.json`).
 *
 *   npx vitest run an-untouched-money-or-settings-box-sends-nothing-controls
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
  <LeagueSettings points="holes-and-match" matchBonus={bonus} pairs={4} playoffs={playoffs} playoffsHeld={false} absentPair="loses" canEdit locked={false} />
);
const allowance = (percent: number) => <RoundAllowance stageId="s1" info={{ allowance: percent, recommended: 95, overridden: true }} />;

let screen: Screen;
beforeEach(() => {
  club.sent.length = 0;
});
afterEach(() => {
  screen?.close();
});

describe("a box A typed in is sent, as typed", () => {
  it("SM-C1 Money: $20 typed in the Birdie box and left is sent as 2000 cents for the Birdie pot", async () => {
    screen = await draw(money(1000, 500));
    const birdie = byLabel(screen, `Stake for ${DERIVED_LABEL.birdies}`);
    await enter(birdie);
    await typeInto(birdie, "20.00");
    await leave(birdie);
    expect(pressesTo("saveSideGame").map((a) => [a[1], a[2]])).toEqual([["birdies", 2000]]);
  });

  it("SP-C1 Skins: $8 typed and Save pressed is sent as 800 cents, for the net pot over all eighteen", async () => {
    screen = await draw(skins(500));
    const box = byIdEnding(screen, "-buyin");
    await enter(box);
    await typeInto(box, "8.00");
    await pressButton(screen, buttonSaying(screen, "Save"));
    const [press] = pressesTo("saveSkinsPot");
    expect(press?.[1]).toMatchObject({ buyInCents: 800, net: true, scope: "full" });
  });

  it("SP-S1 Skins: Front 9 chosen with the $5 buy-in untouched and its start pressed: a new Front 9 pot is started at the $5 on screen (Golf, 23 Dec, piece D 2)", async () => {
    screen = await draw(skins(500));
    await typeInto(byIdEnding(screen, "-holes"), "front");
    await pressButton(screen, buttonSaying(screen, "Start a Front 9 game"));
    const [press] = pressesTo("saveSkinsPot");
    expect(press?.[1], "another nine is a new pot, a create: the buy-in on screen goes with it").toMatchObject({ buyInCents: 500, net: true, scope: "front" });
  });

  it("CT-C1 Cup: 15 typed and Rowan chosen are both sent", async () => {
    screen = await draw(cup(14.5, ""));
    const points = byId(screen, "cup-target");
    await enter(points);
    await typeInto(points, "15");
    await typeInto(byId(screen, "cup-holder"), "rowan");
    await submit(screen);
    const [press] = pressesTo("setCupSettings");
    expect([press?.[0], press?.[1]]).toEqual([15, "rowan"]);
  });

  it("LS-C1 League: 6 pairs typed are sent as 6", async () => {
    screen = await draw(league(2, 0));
    const pairs = byId(screen, "league-pairs");
    await enter(pairs);
    await typeInto(pairs, "6");
    await pressButton(screen, buttonSaying(screen, "Save league settings"));
    const [press] = pressesTo("setLeagueSettings");
    expect((press?.[0] as { pairs?: unknown } | undefined)?.pairs).toBe(6);
  });

  it("RA-C1 Allowance: Change, 75 typed, Save: 75 is sent for the round", async () => {
    screen = await draw(allowance(100));
    await pressButton(screen, buttonSaying(screen, "Change"));
    const box = byLabel(screen, "Handicap allowance percent");
    await enter(box);
    await typeInto(box, "75");
    await pressButton(screen, buttonSaying(screen, "Save"));
    const [press] = pressesTo("setStageAllowance");
    expect([press?.[0], press?.[1]]).toEqual(["s1", 75]);
  });

  it("RC-C1 Rounds & formats: 15 points to win typed and Save the cup pressed: 15 is sent", async () => {
    const cupLine = (cup: CupSettingsView) => (
      <RoundsCard {...roundsProps([round(1, { type: "Team Session", format: "Four-Ball", label: "Session 1" })], { cup, asked: "to-win", unit: "Session" })} />
    );
    screen = await draw(cupLine({ teams: TEAMS, pointsToWin: 14.5, holder: "" }));
    const points = the(screen, "the points to win box", (n) => n.nodeName === "INPUT" && n.props.placeholder === "More than half");
    await enter(points);
    await typeInto(points, "15");
    await pressButton(screen, saying(screen, "Save the cup"));
    const [press] = pressesTo("setCupSettings");
    expect(press?.[0]).toBe(15);
  });

  it("RT-C1 a team round's allowance: Change, 75 typed, Save: 75 is sent for the round", async () => {
    screen = await draw(<RoundTeamScoring stageId="r1" info={stagesOf([round(1, { format: "Four-Ball", share: 100 })])[0].teamScoring!} />);
    await pressButton(screen, buttonSaying(screen, "Change"));
    const box = byLabel(screen, "Handicap allowance percent");
    await enter(box);
    await typeInto(box, "75");
    await pressButton(screen, buttonSaying(screen, "Save"));
    const [press] = pressesTo("setStageAllowance");
    expect([press?.[0], press?.[1]]).toEqual(["r1", 75]);
  });
});

describe("a box nobody typed in, with nobody else's change, sends nothing", () => {
  it("SM-C2 Money: the Birdie box entered and left untouched, its $10 as the club holds it: nothing is sent", async () => {
    screen = await draw(money(1000, 500));
    const birdie = byLabel(screen, `Stake for ${DERIVED_LABEL.birdies}`);
    await enter(birdie);
    await leave(birdie);
    expect(pressesTo("saveSideGame"), "a stake box nobody typed in sent a stake").toEqual([]);
  });
});
