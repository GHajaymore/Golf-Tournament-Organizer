import { describe, expect, it } from "vitest";
import { navForRole } from "../nav";
import { everyEntry, lifecycleNav } from "../nav-lifecycle";
import { ROUNDS_SHOWN, everyRow, reasonBeside, shellNav, type ShellNav } from "../nav-shell";
import { NO_MERGES, SCREEN_KEYS, type ScreenKey } from "../domain/console-merges";
import { stopWord } from "../domain/lifecycle-words";
import type { LifecycleTrack } from "../domain/lifecycle-track";
import type { Family, TournamentFacts } from "../domain/tournament-status";
import type { Role } from "../roles";
import { trackOfFacts } from "../domain/__tests__/track-fixtures";
import { FAMILIES, FAMILY_FIXTURES, completed, facts, launched, playedOut, round } from "../domain/__tests__/tournament-facts-fixtures";
import { KEEPS_SIDEBAR, framed, keepsSidebar, pathOf, roomSaysNext } from "../shell-here";

/**
 * THE DESKTOP FRAME'S ARRANGEMENT (RD-15): the menu and the track, as one list.
 *
 *   nothing lost     every entry of the menu it is handed is drawn once, for both roles that run an event, every shape, every family
 *                    at every stage, with the rooms as they are and with every new room shown
 *   no second rule   the stops are the track's, in the track's order, with the track's states and reasons
 *   everywhere       the frame is the console's, not a room's: no event open is the bar alone, and the sidebar is kept only where named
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
  return { nav: shellNav(menu, track, flat, role === "admin"), menu };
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
            expect(rows[i].stop).toMatchObject({ state, word: stopWord(state, s.optional), now: isNow, required: !s.optional });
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
    const held = shellNav(lifecycleNav(flat, track), { ...track, job: { ...track.job, enabled: false } }, flat, true);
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
    const row = everyRow(shellNav(lifecycleNav(flat, track), track, flat, true)).find((r) => r.label === "Prizes & side games")!;
    expect(row.stop).not.toBeNull();
    expect(row.href).toBeNull();
  });
});

describe("an assistant's rail has no link to an Organizer's act", () => {
  const HERS = ["setup-publish", "final"];
  it("Publish to players and Make results final are links for an Organizer and words for an assistant, in every family at every stage", () => {
    let organizers = 0;
    for (const family of FAMILIES.filter((f) => f !== "casual")) {
      for (const [stage, at] of STAGES) {
        const track = trackOf(at(dated(family)));
        const org = arranged("admin", EVERYTHING, track, ALL).nav;
        const asst = arranged("assistant", EVERYTHING, track, ALL).nav;
        const rowsOf = (n: ShellNav) => everyRow(n).filter((r) => HERS.includes(r.key));
        for (const r of rowsOf(org)) {
          // CONTROL: the Organizer's row is a link to where the press is.
          expect(r.href, `${family} ${stage} Organizer ${r.key}`).toBe("/dashboard");
          organizers++;
        }
        const hers = rowsOf(asst);
        expect(hers.map((r) => r.key), `${family} ${stage}: the line stays`).toEqual(rowsOf(org).map((r) => r.key));
        for (const r of hers) {
          expect(r.href, `${family} ${stage} assistant ${r.key}`).toBeNull();
          expect(r.stop, `${family} ${stage} assistant ${r.key}: its state stays`).not.toBeNull();
        }
        // Every other row is as it was: the assistant's rail, asked as if she were the Organizer, differs in those two rows only.
        const flat = navForRole("assistant", undefined, EVERYTHING);
        const menu = lifecycleNav(flat, track, { merges: ALL, role: "assistant" });
        const asOrganizer = shellNav(menu, track, flat, true);
        const rest = (n: ShellNav) => everyRow(n).filter((r) => !HERS.includes(r.key));
        expect(rest(asst), `${family} ${stage}`).toEqual(rest(asOrganizer));
      }
    }
    expect(organizers, "CONTROL: an Organizer's two rows were read").toBeGreaterThan(20);
  });
});

describe("a long season's rail is still a rail", () => {
  const season = (n: number, closed: number) =>
    trackOf(launched(facts({ startOn: "2026-06-01", endOn: "2026-12-30", rounds: Array.from({ length: n }, (_, i) => round({ id: `w${i + 1}`, position: i, closed: i < closed, hasResult: i < closed })) })));
  it("up to six rounds are all drawn; past that, the one the event is at, its neighbours, and the rest folded", () => {
    const flat = navForRole("admin", undefined, {});
    const of = (t: LifecycleTrack) => everyRow(shellNav(lifecycleNav(flat, t), t, flat, true)).filter((r) => r.key.startsWith("round-"));
    expect(of(season(ROUNDS_SHOWN, 2)).filter((r) => r.folded)).toEqual([]);
    const rows = of(season(20, 8));
    expect(rows).toHaveLength(20);
    expect(rows.filter((r) => !r.folded).map((r) => r.label)).toEqual(["Round 8", "Round 9", "Round 10"]);
  });
});

describe("the frame is the console's, not a room's", () => {
  it("with no event open there is no track, and the menu is laid out all the same: the club's rooms in the bar, nothing lost", () => {
    for (const role of RUNS) {
      for (const shape of SHAPES) {
        const flat = navForRole(role, undefined, shape);
        const nav = shellNav(flat, null, flat, role === "admin");
        expect(nav.groups, "no stops without a track").toEqual([]);
        const rows = everyRow(nav);
        const keys = rows.map((r) => r.key);
        expect(new Set(keys).size, "a key is used twice").toBe(keys.length);
        expect(keys.sort(), `${role} ${JSON.stringify(shape)}`).toEqual(everyEntry(flat).map((e) => e.key).sort());
      }
    }
    // CONTROL: the club's rooms were among them.
    const flat = navForRole("admin", undefined, {});
    expect(shellNav(flat, null, flat, true).club.rows.length).toBeGreaterThan(0);
  });

  it("no address keeps the old sidebar, and the list only shrinks (RD-36 deletes it)", () => {
    expect(Object.keys(KEEPS_SIDEBAR)).toEqual([]);
    for (const p of ["/print", "/series", "/guide", "/account", "/tournaments", "/registration", "/zz-made-up", "/"]) expect(keepsSidebar(p), p).toBe(false);
  });

  it("an address kept is the address and what is under it, and nothing that only begins like it", () => {
    const keeps = { "/event": "kept for the test" };
    expect([keepsSidebar("/event", keeps), keepsSidebar("/event/x", keeps), keepsSidebar("/events", keeps), keepsSidebar("/registration", keeps), keepsSidebar(null, keeps)]).toEqual([true, true, false, false, false]);
    expect([framed(["/event"], "/event/x"), framed(["/event"], "/events")]).toEqual([true, false]);
  });

  it("a row whose link carries a query or a fragment is still the screen at its path", () => {
    expect([pathOf("/stages?round=2"), pathOf("/stages#x"), pathOf("/stages")]).toEqual(["/stages", "/stages", "/stages"]);
  });

  it("a room says what is next itself only at an address it is handed, compared whole: no list is kept in the browser's file", () => {
    const docked = ["/zz-event", "/zz-rounds"];
    for (const p of docked) expect(roomSaysNext(p, docked)).toBe(true);
    // Under it, beside it, or with nothing handed: the frame says it.
    expect([roomSaysNext("/zz-event/x", docked), roomSaysNext("/zz-events", docked), roomSaysNext("/leaderboard", docked), roomSaysNext(null, docked)]).toEqual([false, false, false, false]);
    expect(docked.map((p) => roomSaysNext(p, []))).toEqual([false, false]);
  });
});
