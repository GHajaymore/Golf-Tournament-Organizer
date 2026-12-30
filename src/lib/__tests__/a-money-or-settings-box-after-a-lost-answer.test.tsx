import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Every press the screens made, in order. `how` answers them one by one: "lost" went, and its answer never came; anything else is yes. */
const club = vi.hoisted(() => {
  const sent: { door: string; args: unknown[] }[] = [];
  const how: ("yes" | "lost")[] = [];
  const doors = () =>
    new Proxy({} as Record<string, unknown>, {
      has: () => true,
      get: (_t, key) =>
        typeof key === "string" && key !== "then"
          ? async (...args: unknown[]) => {
              sent.push({ door: key, args });
              if (how.shift() === "lost") throw new TypeError("Failed to fetch");
              return { ok: true };
            }
          : undefined,
    });
  return { sent, how, doors };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/money",
  redirect: () => {},
  notFound: () => {},
  unstable_rethrow: () => {},
  unstable_isUnrecognizedActionError: () => false,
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
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/components/RoomLink", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { ContestsClient } from "@/components/ContestsClient";
import { SkinsPotClient, type SkinsView } from "@/components/SkinsPotClient";
import { CupTile } from "@/components/CupTile";
import { LeagueSettings } from "@/components/LeagueSettings";
import { RoundAllowance } from "@/components/RoundAllowance";
import { DERIVED_LABEL } from "@/lib/domain/derived-games";
import { gamePressOf, judgeStake, stakeSeenAs } from "@/lib/domain/game-press";
import { SEEN_MOST } from "@/lib/domain/seen-figure";
import { seenAll } from "./a-press-says-what-it-saw";
import { buttonSaying, byId, byIdEnding, byLabel, draw, enter, leave, pressButton, submit, typeInto, type Screen } from "./untouched-money-box-harness";

/**
 * A PHONE THAT LOST ITS ANSWER, THEN ANOTHER FIGURE: WHAT THE FIVE MONEY AND SETTINGS SCREENS SEND (slot 17 of the launch order; the
 * Golf Product Lead's ruling of 23 Dec 2026, R1). Hard cases written before the build, by the Test Engineer, not the builder. What the
 * club does with it is `a-money-or-settings-press-after-a-lost-answer.audit.test.ts`.
 *
 * The secretary types a figure and saves; the phone loses the answer; she types another and saves. The club may hold either the figure
 * the box opened on or the one she sent, so the second press says she saw BOTH, the newest first. Saying only the first, her own
 * saved figure is refused as somebody else's; saying only the second, it is refused when the first press never landed.
 *
 *   -1  the first answer lost: the second press carries the new figure, and says both figures were seen, newest first
 *   -C  CONTROL, green today: the first answered yes: the second figure is sent as typed
 *
 *   GP-1..5  what the two money doors read of such a press (`gamePressOf`, `judgeStake`, `domain/game-press.ts`): a list, its newest
 *            first; at most `SEEN_MOST`; one whose newest is no record is not a clear press; a note over any note this person saw
 *
 * RED today, every -1 row, at the first expectation it meets: no screen says what it saw, and the league's form and the cup's tile
 * let the lost answer through, which takes the form off the screen.
 *
 *   npx vitest run a-money-or-settings-box-after-a-lost-answer
 */
const FIELD = [{ id: "p1", name: "zz Perpetua Hollowell", playing: true }, { id: "p2", name: "zz Ambrose Quennell", playing: true }];
const EVERYONE = FIELD.map((p) => p.id);
const money = () => (
  <ContestsClient
    roundLabel="Round 1" stageId="s1" headToHead={false} contests={[]} field={FIELD}
    sideGames={[{ id: "game-birdies", kind: "birdies", buyInCents: 1000, stakeNote: "", entrantIds: EVERYONE, pending: [], entryMode: "opt-in", excluded: [] }]}
  />
);
const pot: SkinsView = {
  buyInCents: 500, stakeNote: "", net: true, scope: "full", roundHoles: 18, entrantIds: EVERYONE, pendingIds: [], field: FIELD,
  result: null, inDispute: false, transfers: [], nameById: Object.fromEntries(FIELD.map((p) => [p.id, p.name])), holes: [],
};
const skins = () => <SkinsPotClient rounds={[{ stageId: "s1", label: "Round 1" }]} activeStageId="s1" view={pot} />;
const cup = () => (
  <CupTile
    teams={[{ id: "larch", name: "zz Larch" }, { id: "rowan", name: "zz Rowan" }]} pointsToWin={14.5} holder="" locked={false} lockWhy={null} pending={false}
    run={(fn) => void Promise.resolve(fn()).catch(() => undefined)}
  />
);
const league = () => <LeagueSettings points="holes-and-match" matchBonus={2} pairs={4} playoffs={0} playoffsHeld={false} absentPair="loses" canEdit locked={false} />;
const allowance = () => <RoundAllowance stageId="s1" info={{ allowance: 100, recommended: 95, overridden: true }} />;

interface Case {
  name: string;
  door: string;
  element: () => React.ReactElement;
  /** The box is opened, typed in and saved, as the person does it. */
  save: (screen: Screen, typed: string) => Promise<void>;
  typed: [string, string];
  /** The figure a press carries, in the door's own units, and the word its fact is seen under. */
  figure: (args: unknown[]) => unknown;
  sent: [number, number];
  fact: string;
  seen: number[];
}
const CASES: Case[] = [
  {
    name: "the stake box: opened on $10, $20 lost, $25 typed",
    door: "saveSideGame", element: money, typed: ["20.00", "25.00"], figure: (a) => a[2], sent: [2000, 2500], fact: "buyInCents", seen: [2000, 1000],
    save: async (screen, typed) => {
      const box = byLabel(screen, `Stake for ${DERIVED_LABEL.birdies}`);
      await enter(box);
      await typeInto(box, typed);
      await leave(box);
    },
  },
  {
    name: "the skins card: opened on $5, $8 lost, $10 typed",
    door: "saveSkinsPot", element: skins, typed: ["8.00", "10.00"], figure: (a) => (a[1] as { buyInCents?: number }).buyInCents, sent: [800, 1000], fact: "buyInCents", seen: [800, 500],
    save: async (screen, typed) => {
      const box = byIdEnding(screen, "-buyin");
      await enter(box);
      await typeInto(box, typed);
      await pressButton(screen, buttonSaying(screen, "Save"));
    },
  },
  {
    name: "the cup tile: opened on 14.5 points, 15 lost, 16 typed",
    door: "setCupSettings", element: cup, typed: ["15", "16"], figure: (a) => a[0], sent: [15, 16], fact: "pointsToWin", seen: [15, 14.5],
    save: async (screen, typed) => {
      const box = byId(screen, "cup-target");
      await enter(box);
      await typeInto(box, typed);
      await submit(screen);
    },
  },
  {
    name: "the league's settings: opened on 2 points for the match, 3 lost, 1 typed",
    door: "setLeagueSettings", element: league, typed: ["3", "1"], figure: (a) => (a[0] as { matchBonus?: number }).matchBonus, sent: [3, 1], fact: "matchBonus", seen: [3, 2],
    save: async (screen, typed) => {
      const box = byId(screen, "league-bonus");
      await enter(box);
      await typeInto(box, typed);
      await pressButton(screen, buttonSaying(screen, "Save league settings"));
    },
  },
  {
    name: "a round's allowance: opened on 100%, 75% lost, 80% typed",
    door: "setStageAllowance", element: allowance, typed: ["75", "80"], figure: (a) => a[1], sent: [75, 80], fact: "allowance", seen: [75, 100],
    save: async (screen, typed) => {
      // The line may still be open after a lost answer, or have shut after a yes: Change opens it again.
      const shut = screen.box.all().find((n) => n.nodeName === "BUTTON" && n.textContent.trim() === "Change");
      if (shut) await pressButton(screen, shut);
      const box = byLabel(screen, "Handicap allowance percent");
      await enter(box);
      await typeInto(box, typed);
      await pressButton(screen, buttonSaying(screen, "Save"));
    },
  },
];

describe("what the money doors read of a press that saw more than one figure", () => {
  const drawn = { buyInCents: 1000, stakeNote: "" };
  const lost = { buyInCents: 2000, stakeNote: "" };

  it("GP-1 one record is a list of one, and a list is read whole, the newest first", () => {
    expect(gamePressOf({ saw: drawn })).toEqual({ kind: "saw", saw: [drawn] });
    expect(gamePressOf({ saw: [lost, drawn] })).toEqual({ kind: "saw", saw: [lost, drawn] });
  });

  it("GP-2 a list whose newest is no record is not a clear press; a later one that is none is dropped", () => {
    for (const saw of [[], ["2000", drawn], [{ buyInCents: -1, stakeNote: "" }, drawn], "2000", null]) expect(gamePressOf({ saw }), JSON.stringify(saw)).toBeNull();
    expect(gamePressOf({ saw: [lost, { buyInCents: 10.5, stakeNote: "" }, drawn] })).toEqual({ kind: "saw", saw: [lost, drawn] });
  });

  it("GP-3 no more than the most a press carries is read", () => {
    const asked = gamePressOf({ saw: Array.from({ length: SEEN_MOST + 4 }, (_, i) => ({ buyInCents: 100 * (i + 1), stakeNote: "" })) });
    expect(asked?.kind === "saw" ? asked.saw.map((s) => s.buyInCents) : null).toEqual(Array.from({ length: SEEN_MOST }, (_, i) => 100 * (i + 1)));
  });

  it("GP-4 a figure this person never saw is refused whichever figures she did; either of hers is written over", () => {
    const sent = { buyInCents: 2500, stakeNote: "" };
    expect(judgeStake({ buyInCents: 1500, stakeNote: "" }, sent, [lost, drawn]).ok).toBe(false);
    for (const held of [lost, drawn]) expect(judgeStake(held, sent, [lost, drawn]), JSON.stringify(held)).toMatchObject({ ok: true, write: ["buyInCents", "stakeNote"] });
    // A note over a note decides nothing (Golf, "Piece D, Fable" 1), once this person has seen the game played for one.
    const pint = { buyInCents: 0, stakeNote: "for a pint" };
    expect(judgeStake({ buyInCents: 0, stakeNote: "for a round" }, { buyInCents: 0, stakeNote: "for lunch" }, [pint, drawn]).ok).toBe(true);
    expect(judgeStake({ buyInCents: 0, stakeNote: "for a round" }, { buyInCents: 0, stakeNote: "for lunch" }, [lost, drawn]).ok).toBe(false);
  });

  it("GP-5 each stake seen goes with its own note: the one it showed, and none beside money she sent herself", () => {
    const seenAs = stakeSeenAs({ buyInCents: 0, stakeNote: "for a pint" });
    expect([2000, 0].map(seenAs)).toEqual([lost, { buyInCents: 0, stakeNote: "for a pint" }]);
    expect(stakeSeenAs(undefined)(0), "nothing there: nothing seen of a note").toEqual({ buyInCents: 0, stakeNote: null });
  });
});

let screen: Screen | undefined;
beforeEach(() => {
  club.sent.length = 0;
  club.how.length = 0;
  // Nothing answers "did it go?" either: the press check is lost with the press, so nobody can say whether the figure landed.
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Failed to fetch");
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  screen?.close();
  screen = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

for (const c of CASES) {
  describe(c.name, () => {
    const presses = () => club.sent.filter((s) => s.door === c.door).map((s) => s.args);

    it("-1 the second press carries the new figure, and says both figures were seen, the newest first", async () => {
      club.how.push("lost");
      screen = await draw(c.element());
      await c.save(screen, c.typed[0]);
      await c.save(screen, c.typed[1]);
      expect(presses().map(c.figure)).toEqual(c.sent);
      expect(seenAll(presses()[1] ?? [], c.fact), "the press does not say she saw both the figure the box opened on and the one she sent").toEqual(c.seen);
    });

    it("-C CONTROL the first is answered yes: the second figure is sent as typed", async () => {
      screen = await draw(c.element());
      await c.save(screen, c.typed[0]);
      await c.save(screen, c.typed[1]);
      expect(presses().map(c.figure)).toEqual(c.sent);
    });
  });
}
