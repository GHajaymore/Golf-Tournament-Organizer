import { describe, it, expect } from "vitest";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SCREEN_ACCESS } from "../roles";
import { DEFAULT_SETTINGS, STANDINGS_HELD, STANDINGS_SCREENS, canSeeLeaderboard } from "../tournament-settings";
import { answerVoiceQuery } from "../domain/voice-query";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A PRIVATE BOARD IS PRIVATE ON EVERY SCREEN (14 Dec 2026).
 *
 * "Blind event: players can't see standings until you publish them" is one promise, and a standing is drawn on many screens:
 * the board, the bracket, the week, the cup, a player's Today, the console's Home, the voice answer, the final report, what a
 * pot paid. This is the one sweep over all of them. It knows the functions that PRODUCE a standing, and every file that calls
 * one must ask who may see it, stand behind a screen that asks, or be a screen only staff can open. A new screen that forgets
 * is red here, by name.
 *
 * What each person is in fact shown is in `a-private-board-is-private-everywhere.audit.test.ts` and, on the screens
 * themselves, `e2e/a-private-board-is-private.spec.ts`.
 */

/** What works out who is leading, who won, or who is through. */
const READERS = /\b(standingRows|cupBoard|overallView|flightStandings|flightPlaceFor|liveBoard|finishingPositions|positionLabel|contestBoard|reportFor|eventReport)\(/;
/** The answers to "may this person see it": the one rule, or the two public ones it has. */
const ASKS = /\b(canSeeLeaderboard|isLeaderboardPublic|mayOpenBoard|reportOpenToPublic|reportAudienceFor)\(|leaderboardVisibility === "public"/;

function tsx(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== "__tests__") tsx(rel, out);
    } else if (/(\.tsx|\/route\.ts)$/.test(rel) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}
const files = [...tsx("src/app"), ...tsx("src/components")];
const importers = (component: string) => files.filter((f) => !f.endsWith(`/${component}.tsx`) && new RegExp(`<${component}\\b`).test(readSource(f)));

/** The screen a page is, by the key it asks `requireScreen` for. */
const screenOf = (source: string) => source.match(/requireScreen\("([\w-]+)"\)/)?.[1] ?? null;
const playersMayOpen = (key: string) => SCREEN_ACCESS[key]?.includes("player") ?? false;

/** Why this file may draw a standing, or null where nothing on the way to it asks. */
function askedBy(file: string, seen: readonly string[] = []): string | null {
  const source = readSource(file);
  const key = screenOf(source);
  if (key && STANDINGS_SCREENS.has(key)) return `requireScreen("${key}") asks`;
  if (key && !playersMayOpen(key)) return `staff only: ${key}`;
  if (ASKS.test(source)) return "asks itself";
  // A component is as private as every screen that draws it.
  const name = file.split("/").pop()!.replace(".tsx", "");
  const drawnBy = /^[A-Z]/.test(name) ? importers(name).filter((f) => !seen.includes(f)) : [];
  return drawnBy.length > 0 && drawnBy.every((f) => askedBy(f, [...seen, file])) ? `drawn only by ${drawnBy.join(", ")}` : null;
}

describe("every screen that draws a standing asks who may see it", () => {
  const readers = files.filter((f) => READERS.test(readSource(f)));

  it("CONTROL: the sweep finds the screens it is about, and would name one that forgot", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    for (const f of [
      "src/app/(player)/me/page.tsx",
      "src/app/(player)/me/board/page.tsx",
      "src/app/(app)/cup/page.tsx",
      "src/app/(app)/dashboard/page.tsx",
      "src/app/(app)/entry/page.tsx",
      "src/app/live/[token]/event/page.tsx",
      "src/components/PublicBoard.tsx",
    ]) {
      expect(readers, "the sweep is blind to this screen").toContain(f);
    }
    // The same file with its question taken out is a file nobody asked: the sweep reads the question, not the address.
    const me = readSource("src/app/(player)/me/page.tsx");
    expect(ASKS.test(me)).toBe(true);
    expect(ASKS.test(me.replaceAll("canSeeLeaderboard(", "always("))).toBe(false);
    expect(screenOf(me), "a player's Today has no screen key to hide behind").toBeNull();
  });

  it("none is drawn without the question", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const forgot = readers.filter((f) => !askedBy(f));
    expect(forgot, "ask canSeeLeaderboard before drawing a standing, or add the screen to STANDINGS_SCREENS").toEqual([]);
  });
});

describe("the one list of screens that ARE the standings", () => {
  it("the door every console screen comes through asks for each of them, and for a player only", () => {
    const helpers = readSource("src/lib/page-helpers.ts");
    const door = helpers.slice(helpers.indexOf("export async function requireScreen("), helpers.indexOf("export async function requireState("));
    expect(door).toContain("await refuseStandingsKeptFromPlayers(session, key)");
    expect(door).toContain("STANDINGS_SCREENS.has(key)");
    expect(door).toContain("!canSeeLeaderboard(settingsOf(event), session.viewRole)");
    expect(readSource("src/lib/nav.ts"), "the menu keeps a list of its own").toContain("STANDINGS_SCREENS.has(key)");
    for (const key of STANDINGS_SCREENS) expect(playersMayOpen(key), `${key} is on the list and players never open it`).toBe(true);
  });

  /**
   * EVERY SCREEN A PLAYER CAN OPEN IS SAID TO BE ONE OR THE OTHER. A new one is in neither, and is red until somebody has
   * looked: is it the standings (`STANDINGS_SCREENS`), or is the board only part of it, or none of it?
   */
  const NOT_THE_STANDINGS: Record<string, string> = {
    dashboard: "Home: its standings ask, and say why they are held",
    me: "Today and the player's own screens, below",
    entry: "the player's own card; its voice answer about the place asks",
    rules: "the rules in force",
    messages: "conversations",
    "group-games": "his own group's games, through gamesShownTo",
  };
  it("a console screen players can open is on it, or is said not to be", () => {
    const open = Object.keys(SCREEN_ACCESS).filter(playersMayOpen).sort();
    expect(open).toEqual([...STANDINGS_SCREENS, ...Object.keys(NOT_THE_STANDINGS)].sort());
  });

  const OWN_SCREENS: Record<string, string> = {
    board: "asks before anything is read",
    calendar: "dates",
    card: "his own card: meFor holds the place",
    events: "the club's events",
    help: "words",
    match: "his own match: meFor holds the place",
    messages: "conversations",
    money: "moneyShownTo and roundMoneyShownTo",
    rules: "the rules in force",
    season: "my-season asks per event",
  };
  it("so is every one of the player's own screens", () => {
    const dirs = readdirSync(join(process.cwd(), "src/app/(player)/me"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    expect(dirs).toEqual(Object.keys(OWN_SCREENS).sort());
    expect(readSource("src/app/(player)/me/board/page.tsx")).toContain("canSeeLeaderboard(");
    expect(readSource("src/lib/services/my-season.ts")).toContain("canSeeLeaderboard(");
  });
});

describe("the payloads a player's screens are built from", () => {
  it("a player's own standing is worked out with the rule, and left without it is the answer that shows less", () => {
    const me = readSource("src/lib/services/me.ts");
    expect(me).toContain('const held = !canSeeLeaderboard(settingsOf(state.event), (typeof who === "string" ? undefined : who.viewRole) ?? "player");');
  });

  it("the final report asks at the sink, so a caller that names the player itself is answered nothing", () => {
    const report = readSource("src/lib/services/event-report.ts");
    const sink = report.slice(report.indexOf("export async function reportFor("));
    expect(sink.indexOf("boardOpenToPlayers(eventId)")).toBeGreaterThan(-1);
    expect(sink.indexOf("boardOpenToPlayers(eventId)")).toBeLessThan(sink.indexOf("cupRounds"));
  });

  it("no screen reads the whole money record: they ask money-shown, which is told who is looking", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const raw = /\b(moneyFor|roundMoneyFor)\(/;
    expect(raw.test("await moneyFor(session.eventId, session.email)")).toBe(true);
    expect(raw.test("await moneyShownTo(session, session.eventId)")).toBe(false);
    expect(files.filter((f) => raw.test(readSource(f))), "use moneyShownTo or roundMoneyShownTo (services/money-shown.ts)").toEqual([]);
    // CONTROL: the screens that draw it do ask the one door.
    expect(readSource("src/app/(player)/me/money/page.tsx")).toContain("moneyShownTo(session, session.eventId)");
    expect(readSource("src/components/money/GroupGames.tsx")).toContain("gamesShownTo(");
  });
});

describe("the voice answer", () => {
  it("gives no place while the organizer keeps the standings, and his own score as ever", () => {
    const ctx = { playerName: "Alex", position: { rank: 3, of: 28 }, scoreText: "+3 thru 12" };
    expect(answerVoiceQuery({ kind: "standing" }, { ...ctx, standingsHeld: true })).toBe(STANDINGS_HELD);
    expect(answerVoiceQuery({ kind: "score", round: null }, { ...ctx, standingsHeld: true })).toContain("+3 thru 12");
    // CONTROL: published, the same question is answered with the place.
    expect(answerVoiceQuery({ kind: "standing" }, ctx)).toBe("You're 3rd of 28.");
  });
});

describe("the rule itself", () => {
  it("staff always, a player once they are published", () => {
    const held = { ...DEFAULT_SETTINGS, leaderboardVisibility: "staff" as const };
    expect(canSeeLeaderboard(held, "player")).toBe(false);
    expect(canSeeLeaderboard(held, "assistant")).toBe(true);
    expect(canSeeLeaderboard({ ...held, leaderboardVisibility: "participants" }, "player")).toBe(true);
    expect(canSeeLeaderboard({ ...held, leaderboardVisibility: "public" }, "player")).toBe(true);
  });
});

it("the tests this names are there", () => {
  for (const f of ["src/lib/__tests__/a-private-board-is-private-everywhere.audit.test.ts", "e2e/a-private-board-is-private.spec.ts"]) {
    expect(existsSync(join(process.cwd(), f)), f).toBe(true);
  }
});
