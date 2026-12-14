import { describe, expect, it } from "vitest";
import { navForRole } from "../nav";
import { everyEntry, lifecycleNav } from "../nav-lifecycle";
import { ROUNDS_SHOWN, everyRow, framePaths, reasonBeside, shellNav, type ShellNav } from "../nav-shell";
import { NO_MERGES, ROOMS, SCREEN_KEYS, mergesShown, type ScreenKey } from "../domain/console-merges";
import { STATE_WORD } from "../domain/lifecycle-words";
import type { LifecycleTrack } from "../domain/lifecycle-track";
import type { Family, TournamentFacts } from "../domain/tournament-status";
import type { Role } from "../roles";
import { trackOfFacts } from "../domain/__tests__/track-fixtures";
import { FAMILIES, FAMILY_FIXTURES, completed, facts, launched, playedOut, round } from "../domain/__tests__/tournament-facts-fixtures";
import { DOCKED_ROOMS, framed, roomSaysNext } from "../shell-here";

/**
 * THE DESKTOP FRAME'S ARRANGEMENT (RD-15): the menu and the track, as one list.
 *
 *   nothing lost     every entry of the menu it is handed is drawn once, for both roles that run an event, every shape, every family
 *                    at every stage, with the rooms as they are and with every new room shown
 *   no second rule   the stops are the track's, in the track's order, with the track's states and reasons
 *   only where       with no new room shown there is no address the frame is drawn on
 *
 * Pure, no database, invented names.
 */

const ALL: ReadonlySet<ScreenKey> = new Set(SCREEN_KEYS);
const FLAGS = ["hasTeamRound", "hasKnockout", "hasCup", "hasWeeks", "isPlayerToo"] as const;
const SHAPES = Array.from({ length: 1 << FLAGS.length }, (_, n) => Object.fromEntries(FLAGS.map((f, i) => [f, (n & (1 << i)) !== 0])));
const EVERYTHING = Object.fromEntries(FLAGS.map((f) => [f, true]));
const RUNS: Role[] = ["admin", "assistant"];
const STAGES: Array<[string, (f: TournamentFacts) => TournamentFacts]> = [
  ["set up", (f) => f],
  ["launched", launched],
  ["played out", playedOut],
  ["completed", completed],
];
const dated = (family: Family) => ({ ...FAMILY_FIXTURES[family](), startOn: "2026-11-28", endOn: "2026-11-29" });

function trackOf(f: TournamentFacts): LifecycleTrack {
  const track = trackOfFacts(f);
  if (!track) throw new Error("a tournament that is not a casual round has a track");
  return track;
}

function arranged(role: Role, shape: object, track: LifecycleTrack, merges: ReadonlySet<ScreenKey>): { nav: ShellNav; menu: ReturnType<typeof lifecycleNav> } {
  const flat = navForRole(role, undefined, shape);
  const menu = lifecycleNav(flat, track, { merges, role });
  return { nav: shellNav(menu, track, flat), menu };
}

/** The menu's entries against the frame's rows: each key once, at the menu's own address. */
function wrong(nav: ShellNav, menu: ReturnType<typeof lifecycleNav>): string[] {
  const rows = everyRow(nav);
  return everyEntry(menu).flatMap((e) => {
    const mine = rows.filter((r) => r.key === e.key);
    if (mine.length !== 1) return [`${e.key} is drawn ${mine.length} times`];
    return mine[0].href === e.href && mine[0].label === e.label ? [] : [`${e.key}: "${mine[0].label}" ${mine[0].href}, not "${e.label}" ${e.href}`];
  });
}

describe("nothing the menu holds is lost, and nothing is in two places", () => {
  it("for both roles, every shape, with the rooms as they are and with every new one", () => {
    const medal = trackOf(dated("stroke"));
    let read = 0;
    for (const role of RUNS) {
      for (const shape of SHAPES) {
        for (const merges of [NO_MERGES, ALL]) {
          const { nav, menu } = arranged(role, shape, medal, merges);
          expect(wrong(nav, menu), `${role} ${JSON.stringify(shape)} ${merges.size}`).toEqual([]);
          const keys = everyRow(nav).map((r) => r.key);
          expect(new Set(keys).size, "a key is used twice").toBe(keys.length);
          read += keys.length;
        }
      }
    }
    expect(read, "CONTROL: rows were read").toBeGreaterThan(1500);
  });

  it("for every family at every stage, with every screen there is", () => {
    for (const family of FAMILIES.filter((f) => f !== "casual")) {
      for (const [stage, at] of STAGES) {
        for (const merges of [NO_MERGES, ALL]) {
          const { nav, menu } = arranged("admin", EVERYTHING, trackOf(at(dated(family))), merges);
          expect(wrong(nav, menu), `${family}, ${stage}`).toEqual([]);
        }
      }
    }
  });

  it("CONTROL: a lost row and a doubled one are both seen", () => {
    const { nav, menu } = arranged("admin", EVERYTHING, trackOf(dated("stroke")), NO_MERGES);
    expect(wrong({ ...nav, more: [] }, menu).length).toBeGreaterThan(0);
    expect(wrong({ ...nav, menu: [...nav.menu, ...nav.club.rows] }, menu).length).toBeGreaterThan(0);
  });
});

describe("the stops are the track's", () => {
  it("every stop is one row of its own group, in the track's order, with its state and its word", () => {
    for (const family of FAMILIES.filter((f) => f !== "casual")) {
      for (const [stage, at] of STAGES) {
        const track = trackOf(at(dated(family)));
        const { nav } = arranged("admin", EVERYTHING, track, ALL);
        for (const g of track.groups) {
          const rows = nav.groups.find((x) => x.key === g.key)!.rows.filter((r) => r.stop);
          expect(rows.map((r) => r.label), `${family} ${stage} ${g.key}`).toEqual(g.steps.map((s) => s.label));
          for (const [i, s] of g.steps.entries()) {
            const isNow = track.now !== null && track.steps[track.now] === s;
            const state = isNow && !track.job.enabled ? "held" : s.state;
            expect(rows[i].stop).toMatchObject({ state, word: STATE_WORD[state], now: isNow, required: !s.optional });
          }
        }
        expect(everyRow(nav).filter((r) => r.stop?.now), `${family} ${stage}`).toHaveLength(track.now === null ? 0 : 1);
      }
    }
  });

  it("a stop and the room it is done in are one row: no stop's room is listed again beside it", () => {
    const track = trackOf(dated("stroke"));
    const { nav } = arranged("admin", EVERYTHING, track, NO_MERGES);
    const setup = nav.groups[0].rows;
    expect(setup.filter((r) => r.label === "Entries")).toHaveLength(1);
    expect(setup.find((r) => r.label === "Entries")).toMatchObject({ key: "registration", href: "/registration", room: true });
    expect(nav.more.map((r) => r.key)).toEqual(expect.arrayContaining(["messages", "print", "access"]));
    expect(nav.club.rows.map((r) => r.key)).toEqual(["tournaments", "roster", "courses", "series", "organization"]);
  });

  it("the count is on the group the event is in, and nowhere else", () => {
    const track = trackOf(dated("stroke"));
    const { nav } = arranged("admin", {}, track, NO_MERGES);
    expect(nav.groups.filter((g) => g.title === track.countWords)).toHaveLength(1);
    expect(nav.groups.filter((g) => /\d/.test(g.title))).toHaveLength(1);
  });

  it("a refused Now reads Needs you, and the Now's own reason is left to the Now", () => {
    const track = trackOf(dated("stroke"));
    const flat = navForRole("admin", undefined, {});
    const held = shellNav(lifecycleNav(flat, track), { ...track, job: { ...track.job, enabled: false } }, flat);
    const row = everyRow(held).find((r) => r.stop?.now)!;
    expect(row.stop).toMatchObject({ state: "held", word: "Needs you", reason: "" });
  });

  it("a reason never opens with the word beside it", () => {
    expect(reasonBeside("Not used", "Not used · fixed because a score is in.")).toBe("Fixed because a score is in.");
    expect(reasonBeside("Optional", "Optional.")).toBe("");
    expect(reasonBeside("To do", "Nobody has entered yet.")).toBe("Nobody has entered yet.");
    for (const family of FAMILIES.filter((f) => f !== "casual")) {
      for (const [, at] of STAGES) {
        for (const r of everyRow(arranged("admin", EVERYTHING, trackOf(at(dated(family))), ALL).nav)) if (r.stop) expect(r.stop.reason.startsWith(r.stop.word), `${r.label}: ${r.stop.reason}`).toBe(false);
      }
    }
  });

  it("a person with no door to a stop's room is told of it and given no link", () => {
    const track = trackOf(dated("stroke"));
    const flat = navForRole("admin", undefined, {}).map((s) => ({ ...s, items: s.items.filter((i) => i.key !== "prizes") }));
    const row = everyRow(shellNav(lifecycleNav(flat, track), track, flat)).find((r) => r.label === "Prizes & side games")!;
    expect(row.stop).not.toBeNull();
    expect(row.href).toBeNull();
  });
});

describe("a long season's rail is still a rail", () => {
  const season = (n: number, closed: number) =>
    trackOf(launched(facts({ startOn: "2026-06-01", endOn: "2026-12-30", rounds: Array.from({ length: n }, (_, i) => round({ id: `w${i + 1}`, position: i, closed: i < closed, hasResult: i < closed })) })));
  it("up to six rounds are all drawn; past that, the one the event is at, its neighbours, and the rest folded", () => {
    const flat = navForRole("admin", undefined, {});
    const of = (t: LifecycleTrack) => everyRow(shellNav(lifecycleNav(flat, t), t, flat)).filter((r) => r.key.startsWith("round-"));
    expect(of(season(ROUNDS_SHOWN, 2)).filter((r) => r.folded)).toEqual([]);
    const rows = of(season(20, 8));
    expect(rows).toHaveLength(20);
    expect(rows.filter((r) => !r.folded).map((r) => r.label)).toEqual(["Round 8", "Round 9", "Round 10"]);
  });
});

describe("the frame is drawn only on a new-look room", () => {
  it("with every room still building there is no address it is drawn on, in production or out of it", () => {
    expect(framePaths(NO_MERGES)).toEqual([]);
    expect(framePaths(mergesShown("?stepper=1", { owner: false }, "preview"))).toEqual([]);
    for (const p of SCREEN_KEYS.flatMap((k) => ROOMS[k].paths)) expect(framed(framePaths(NO_MERGES), p), p).toBe(false);
  });

  it("with one room shown, that room's addresses and nothing that only begins like them", () => {
    const paths = framePaths(new Set<ScreenKey>(["event"]));
    expect(paths).toEqual(["/event"]);
    expect([framed(paths, "/event"), framed(paths, "/event/x"), framed(paths, "/events"), framed(paths, "/registration"), framed(paths, null)]).toEqual([true, true, false, false, false]);
  });

  it("a room with its own foot is the one that says what is next", () => {
    expect(DOCKED_ROOMS.length).toBeGreaterThan(0);
    for (const p of DOCKED_ROOMS) expect(roomSaysNext(p)).toBe(true);
    expect(roomSaysNext("/leaderboard")).toBe(false);
  });
});
