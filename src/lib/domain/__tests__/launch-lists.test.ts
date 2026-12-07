import { describe, it, expect } from "vitest";
import { LAUNCH_SENDS_NOTHING, TEE_TIMES_NOT_PUBLISHED, launchListsOf, teeTimesFactsOf, type LaunchListSettings } from "../launch-lists";
import { LOCK_SCOPES, SCOPE_WORDS, lockFactsOf, type Family, type LockScope } from "../tournament-status";
import { ROUNDS_UNDER_WAY } from "../round-change";
import type { LaunchWarning } from "../launch-check";
import { FAMILIES, FAMILY_FIXTURES, round } from "./tournament-facts-fixtures";
import { readSource } from "../../__tests__/source";

/**
 * THE LAUNCH DIALOG'S THREE LISTS (R10b; Q2, the Tournament Director), per family.
 *
 * The expected scopes are worked from the lock table in docs/claude/lock-scopes.md, not by asking `locksFor` and copying: launch
 * locks the seven blanket scopes (details, rounds, field, flights, draw, sides, cup); money, the tee sheet and a casual round's
 * are not; a flighted knockout's draw stays open until a result; a league's sides are read at completion only (B115, B115b).
 */

const BLANKET: readonly LockScope[] = ["details", "rounds", "field", "flights", "draw", "sides", "cup"];
const settings: LaunchListSettings = { leaderboardVisibility: "participants", teeSheetPublished: false, teeSheetAsked: false };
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
  it("says who sees the board, in the settings' own words, and that launching does not change it", () => {
    const lists = launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES.stroke()), { ...settings, leaderboardVisibility: "public" });
    const board = lists.players.find((p) => p.key === "board");
    expect(board?.text).toContain("Anyone with the link");
    expect(board?.text).toContain("Launching does not change this");
    const blind = launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES.stroke()), { ...settings, leaderboardVisibility: "staff" });
    expect(blind.players.find((p) => p.key === "board")?.text).toContain("Organizers only");
  });

  it("says the tee times are published only when a sheet has been", () => {
    const f = lockFactsOf(FAMILY_FIXTURES.stroke());
    expect(launchListsOf({ warnings: [] }, f, settings).players.map((p) => p.key)).toEqual(["board", "message"]);
    expect(launchListsOf({ warnings: [] }, f, { ...settings, teeSheetPublished: true }).players.map((p) => p.key)).toEqual(["board", "teeTimes", "message"]);
  });

  /**
   * THE TD'S LIST 2, #1339 (PE ruling F1, a `home` flip blocker): where a tee sheet is the question and none is published,
   * the list says so, rather than saying nothing about tee times. Where no round has a tee sheet (a match, a league whose
   * players arrange their own, a cup), nothing about tee times is said at all.
   */
  it("says the tee times are not published yet where a sheet is the question and none is", () => {
    const f = lockFactsOf(FAMILY_FIXTURES.stroke());
    const lines = (s: Partial<LaunchListSettings>) => launchListsOf({ warnings: [] }, f, { ...settings, ...s }).players.map((p) => p.text);
    expect(lines({ teeSheetAsked: true })).toEqual([expect.stringContaining("The leaderboard"), TEE_TIMES_NOT_PUBLISHED, LAUNCH_SENDS_NOTHING]);
    expect(TEE_TIMES_NOT_PUBLISHED).toBe("Tee times are not published yet.");
    expect(lines({ teeSheetAsked: true, teeSheetPublished: true })).toContain("Tee times are published.");
    expect(lines({ teeSheetAsked: true, teeSheetPublished: true })).not.toContain(TEE_TIMES_NOT_PUBLISHED);
    // CONTROL: no round asks for a tee sheet, so tee times are not mentioned.
    expect(lines({ teeSheetAsked: false }).some((t) => /tee times/i.test(t))).toBe(false);
  });

  it("reads both tee-time facts from the machine's rounds, per family: asked only where a round turns up together", () => {
    for (const family of FAMILIES) {
      const rounds = FAMILY_FIXTURES[family]().rounds;
      const asked = rounds.some((r) => r.teeSheetSaved !== null);
      expect(teeTimesFactsOf(rounds), family).toEqual({ teeSheetPublished: false, teeSheetAsked: asked });
    }
    const medal = FAMILY_FIXTURES.stroke().rounds;
    expect(teeTimesFactsOf(medal).teeSheetAsked).toBe(true);
    expect(teeTimesFactsOf(FAMILY_FIXTURES.match().rounds).teeSheetAsked).toBe(false);
    expect(teeTimesFactsOf(medal.map((r) => ({ ...r, teeSheetPublished: true }))).teeSheetPublished).toBe(true);
  });

  it("says that no message goes out, because launching sends none", () => {
    expect(launchListsOf({ warnings: [] }, lockFactsOf(FAMILY_FIXTURES.stroke()), settings).players.at(-1)?.text).toBe(LAUNCH_SENDS_NOTHING);
  });
});

/**
 * THE MESSAGE LINE IS TRUE ONLY WHILE `launchNow` SENDS NOTHING. Read from its body, comments out: any call that tells a
 * person (an email, a push, a notice, a round-moved or field notification) would make the line false the day it landed.
 */
const SENDS = /\b(notify\w*|send\w*|email\w*|push\w*|sms\w*|announce\w*|broadcast\w*)\s*\(/i;
function launchNowBody(src: string): string {
  const start = src.indexOf("async function launchNow(");
  if (start < 0) throw new Error("launchNow is not found: the sweep reads nothing");
  const rest = src.slice(start);
  const end = rest.indexOf("\nexport ", 1);
  return end < 0 ? rest : rest.slice(0, end);
}
describe("the message line is read from launchNow", () => {
  const body = launchNowBody(readSource("src", "app", "actions", "tournament.ts"));
  it("CONTROL: the body found is launchNow's (it launches), and is not the whole file", () => {
    expect(body).toMatch(/status: "live"/);
    expect(body.length).toBeLessThan(2500);
  });
  it("launchNow tells nobody anything", () => {
    expect(body.match(SENDS), "launchNow now sends something: say so in the dialog (LAUNCH_SENDS_NOTHING)").toBeNull();
  });
  it("CONTROL: a launch that notified the field would be caught", () => {
    expect("await notifyFieldChange(eventId, x);".match(SENDS)).not.toBeNull();
    expect("await sendEmail(a, b);".match(SENDS)).not.toBeNull();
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
