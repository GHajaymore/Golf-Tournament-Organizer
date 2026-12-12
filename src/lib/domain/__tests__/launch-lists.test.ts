import { describe, it, expect } from "vitest";
import { launchListsOf, type LaunchListSettings } from "../launch-lists";
import { PUBLISH_NO_SHEET_SAVED, PUBLISH_SENDS_NOTHING, PUBLISH_SENDS_TEE_TIMES, publishToPlayers } from "../publish-to-players";
import { LOCK_SCOPES, SCOPE_WORDS, lockFactsOf, type Family, type LockScope } from "../tournament-status";
import { ROUNDS_UNDER_WAY } from "../round-change";
import type { LaunchWarning } from "../launch-check";
import { FAMILIES, FAMILY_FIXTURES, round } from "./tournament-facts-fixtures";

/**
 * THE LAUNCH DIALOG'S THREE LISTS (R10b; Q2, the Tournament Director), per family.
 *
 * The expected scopes are worked from the lock table in docs/claude/lock-scopes.md, not by asking `locksFor` and copying: launch
 * locks the seven blanket scopes (details, rounds, field, flights, draw, sides, cup); money, the tee sheet and a casual round's
 * are not; a flighted knockout's draw stays open until a result; a league's sides are read at completion only (B115, B115b).
 */

const BLANKET: readonly LockScope[] = ["details", "rounds", "field", "flights", "draw", "sides", "cup"];
const settings: LaunchListSettings = { leaderboardVisibility: "participants", tells: [] };
const warn = (n: number): LaunchWarning => ({ says: `Thing ${n} is open.`, fix: `Do ${n}`, href: `/s${n}`, screen: `Screen ${n}`, afterLaunch: "open" });

/** What the Rules of the app say becomes fixed at launch, by family: the table above, by hand. */
function expectedFixed(family: Family): LockScope[] {
  if (family === "casual") return [];
  if (family === "flightedKnockout") return BLANKET.filter((s) => s !== "draw");
  if (family === "league") return BLANKET.filter((s) => s !== "sides");
  return [...BLANKET];
}

describe("list 1: what becomes fixed", () => {
  for (const family of FAMILIES) {
    it(`${family}: names exactly the scopes launch locks, in their banner words`, () => {
      const lists = launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES[family]()), settings);
      expect(lists.fixed.map((f) => f.scope)).toEqual(expectedFixed(family));
      for (const f of lists.fixed) expect(f.label).toBe(SCOPE_WORDS[f.scope]);
    });
  }

  it("never names money or the tee sheet: nothing about them locks at launch", () => {
    for (const family of FAMILIES) {
      const scopes = launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES[family]()), settings).fixed.map((f) => f.scope);
      expect(scopes).not.toContain("money");
      expect(scopes).not.toContain("teeSheet");
    }
  });

  it("a league names sides only at completion: the sides are not in its launch list", () => {
    const scopes = launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES.league()), settings).fixed.map((f) => f.scope);
    expect(scopes).not.toContain("sides");
    expect(scopes).toContain("rounds");
  });

  it("Rounds carries the Rounds banner's own lines: a round stays open until it has scores", () => {
    const rounds = launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES.stroke()), settings).fixed.find((f) => f.scope === "rounds");
    expect(rounds?.says).toBe(ROUNDS_UNDER_WAY.join(" "));
    expect(rounds?.says).toMatch(/Until a round has scores/);
    // …and no other scope says anything beyond its name.
    const others = launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES.stroke()), settings).fixed.filter((f) => f.scope !== "rounds");
    expect(others.every((f) => f.says === "")).toBe(true);
  });

  it("a tournament already live has nothing left to fix", () => {
    const live = { ...lockFactsOf(FAMILY_FIXTURES.stroke()), status: "live" };
    expect(launchListsOf({ warnings: [] }, live, settings).fixed).toEqual([]);
  });

  it("CONTROL: every scope the machine knows is either listed or has a reason not to be", () => {
    const listed = new Set(FAMILIES.flatMap((f) => launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES[f]()), settings).fixed.map((x) => x.scope)));
    expect([...LOCK_SCOPES].filter((s) => !listed.has(s)).sort()).toEqual(["money", "teeSheet"]);
  });
});

describe("list 2: what players see the moment it is pressed", () => {
  it("says who sees the board, in the settings' own words, and that publishing does not change it", () => {
    const lists = launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES.stroke()), { ...settings, leaderboardVisibility: "public" });
    const board = lists.players.find((p) => p.key === "board");
    expect(board?.text).toContain("Anyone with the link");
    expect(board?.text).toContain("Publishing does not change this");
    const blind = launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES.stroke()), { ...settings, leaderboardVisibility: "staff" });
    expect(blind.players.find((p) => p.key === "board")?.text).toContain("Organizers only");
  });

  /**
   * THE SECOND LIST IS THE PUBLISH RULE'S OWN LINES (S4, 9 Dec): after the board's line it says exactly what
   * `publishToPlayers` answered, so the dialog cannot promise a sheet the press does not publish.
   */
  const tellsFor = (rounds: Parameters<typeof publishToPlayers>[0]["rounds"]) => {
    const said = publishToPlayers({ status: "draft", launchRefusal: null, rounds });
    if (!said.ok) throw new Error(said.refusal);
    return said.tells;
  };
  const lines = (tells: LaunchListSettings["tells"]) =>
    launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES.stroke()), { ...settings, tells }).players.map((p) => p.text);

  it("names the rounds whose times go out, and that each player on them is sent theirs", () => {
    const saved = round({ id: "r1", position: 0, label: "Round 1", teeSheetSaved: true, teeSheetPublished: false });
    expect(lines(tellsFor([saved]))).toEqual([expect.stringContaining("The leaderboard"), "Tee times go out for Round 1.", PUBLISH_SENDS_TEE_TIMES]);
  });

  it("says no tee sheet is saved, and that no message goes out, where a sheet is the question and none is", () => {
    const none = round({ id: "r1", position: 0, label: "Round 1", teeSheetSaved: false, teeSheetPublished: false });
    expect(lines(tellsFor([none]))).toEqual([expect.stringContaining("The leaderboard"), PUBLISH_NO_SHEET_SAVED, PUBLISH_SENDS_NOTHING]);
  });

  it("says nothing about tee times where no round has a tee sheet (a match, a cup)", () => {
    const none = round({ id: "r1", position: 0, label: "Round 1", teeSheetSaved: null, teeSheetPublished: false });
    expect(lines(tellsFor([none])).some((t) => /tee times/i.test(t))).toBe(false);
  });

  it("promises nothing where the press is refused: the board's line alone", () => {
    expect(lines([])).toEqual([expect.stringContaining("The leaderboard")]);
  });
});

describe("list 3: not done yet, and not stopping you", () => {
  it("is absent when nothing is open, in every family", () => {
    for (const family of FAMILIES) {
      expect(launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES[family]()), settings).open).toBeNull();
    }
  });

  it("is `launchRows` of the warnings: three are three rows, a fourth folds into 'also open'", () => {
    const f = lockFactsOf({ ...FAMILY_FIXTURES.stroke(), rounds: [round({ id: "r1", position: 0 })] });
    const three = launchListsOf({ warnings: [warn(1), warn(2), warn(3)] }, f, settings).open;
    expect(three?.rows.map((w) => w.href)).toEqual(["/s1", "/s2", "/s3"]);
    expect(three?.alsoOpen).toEqual([]);
    const four = launchListsOf({ warnings: [warn(1), warn(2), warn(3), warn(4)] }, f, settings).open;
    expect(four?.rows.map((w) => w.href)).toEqual(["/s1", "/s2"]);
    expect(four?.alsoOpen.map((w) => w.href)).toEqual(["/s3", "/s4"]);
  });

  it("keeps each line's link to its own home", () => {
    const open = launchListsOf({ warnings: [warn(1)] }, lockFactsOf(FAMILY_FIXTURES.stroke()), settings).open;
    expect(open?.rows[0]).toMatchObject({ href: "/s1", fix: "Do 1" });
  });
});
