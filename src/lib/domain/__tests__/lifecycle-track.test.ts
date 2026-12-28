import { describe, it, expect } from "vitest";
import { tournamentJob, whatsNextLegacy, type TournamentJobFacts } from "../needs-you-now";
import { readSource } from "../../__tests__/source";
import { cardPressOf, endEarlyOf, menuPhaseOf, playStepFor, stepperOpenOn, trackFrom } from "../lifecycle-track";
import { eventNext, type EventNextFacts } from "../event-next";
import { ALL_CELLS, TODAY as CELL_TODAY } from "./event-next-fixtures";
import { eventNextOfFacts, nextFactsOf, trackOfFacts } from "./track-fixtures";
import { shortDate } from "../round-dates";
import { tournamentStatus, type RoundFacts, type TournamentFacts, type TournamentStatus } from "../tournament-status";
import { FAMILY_FIXTURES, completed, facts, launched, playedOut, round } from "./tournament-facts-fixtures";

/**
 * THE LIFECYCLE STEPPER (B03) — ONE ANSWER WITH THE DASHBOARD AND THE HOME.
 *
 * The panel's ruling of 9 Nov: the stepper, the dashboard card's button and What's next's first line
 * for a tournament are ONE job (`tournamentJob`), and never "Make results final" while golf is being
 * played. Three blocks:
 *
 *   the table      a two-round medal walked the way an organizer walks it — set up, refused, ready,
 *                  launched, the tee sheet, day 1, a dispute, every card in, between rounds, day 2,
 *                  play over, completed — and at each stage the button, the stop and the count, worked
 *                  out at the desk (what a tournament director would press), not copied from the code
 *   every shape    each family at each stage, with THREE flights where flights matter, held to the
 *                  invariants: one current stop, held exactly when the button is refused, its reason
 *                  the refusal word for word, every unfinished stop a reason
 *   agreement      the stepper's press IS the job; the dashboard's press is the job; What's next's first
 *                  line for the tournament is the job — over the table, every shape, and generated
 *                  tournaments
 *
 * Pure: facts in, answers out. Every name is invented.
 */

const TODAY = "2026-11-20"; // a Friday
const day = (iso: string) => shortDate(iso, "en-GB");

/** The job facts for a tournament, its status the machine's own (`tournamentStatus`), never written by hand. */
type Facts = TournamentJobFacts & { status: TournamentStatus };
function jobFacts(f: TournamentFacts, over: Partial<TournamentJobFacts> = {}): Facts {
  return {
    eventId: "e1",
    name: "zz-stepper Quillstone Club Championship",
    awaitingApproval: 0,
    entriesClose: "",
    nextSheet: null,
    board: null,
    startOn: f.startOn,
    endOn: f.endOn,
    ...over,
    status: tournamentStatus(f),
  };
}


/* ---------------------------------------------------------- the two-round medal */

const r1 = (o: Partial<RoundFacts> = {}) => round({ id: "r1", position: 0, ...o });
const r2 = (o: Partial<RoundFacts> = {}) => round({ id: "r2", position: 1, ...o });
const medal = (o: Partial<TournamentFacts> = {}) =>
  facts({ startOn: "2026-11-28", endOn: "2026-11-29", confirmed: 24, groups: 0, rounds: [r1(), r2()], ...o });
const board = (o: Partial<NonNullable<TournamentJobFacts["board"]>> = {}): NonNullable<TournamentJobFacts["board"]> => ({
  roundId: "r1",
  round: "Round 1",
  day: "2026-11-28",
  closed: false,
  unit: "cards",
  started: 20,
  certified: 18,
  total: 24,
  ...o,
});

/* ---------------------------------------------------------- the projection */

const trackOf = (f: TournamentFacts, over: Partial<EventNextFacts> = {}, today = TODAY) => trackOfFacts(f, over, today)!;
const BOARD: EventNextFacts["board"] = { roundId: "r1", round: "Round 1", day: "2026-11-28", closed: false, unit: "cards", started: 20, certified: 18, total: 24 };

describe("the track is eventNext, arranged and never judged again", () => {
  it("every family at every stage: the track says exactly what eventNext says (job, Now, count, phase, stops)", () => {
    let cells = 0;
    for (const c of ALL_CELLS) {
      const next = eventNext({ status: c.status, facts: c.next, today: CELL_TODAY, day })!;
      const track = trackFrom(next, c.status);
      const at = `${c.family} ${c.phase}`;
      expect(track.job, at).toBe(next.job);
      expect(track.now, at).toBe(next.now);
      expect(track.count, at).toBe(next.count);
      expect(track.phaseWord, at).toBe(next.phaseWord);
      // The track names a room as eventNext does (S6a-2: eventNext names each room once, from `room-names.ts` under the preview).
      expect(track.steps.map((s) => [s.key, s.state, s.label, s.href]), at).toEqual(next.stops.map((s) => [s.key, s.state, s.label, s.href]));
      // The flat list and the groups are one list.
      expect(track.groups.flatMap((g) => g.steps), at).toEqual(track.steps);
      // The menu's four places hold every stop once.
      expect(track.phases.flatMap((p) => p.steps), at).toHaveLength(track.steps.length);
      cells++;
    }
    expect(cells, "a sweep over nothing proves nothing").toBe(ALL_CELLS.length);
    expect(cells).toBeGreaterThanOrEqual(28);
  });

  it("the groups are Set up, Play and Finish, and the count reads both figures over the Now's group", () => {
    const track = trackOf(medal());
    expect(track.groups.map((g) => g.title)).toEqual(["Set up", "Play", "Finish"]);
    expect(track.count.group).toBe("setup");
    // A medal with no flights and no prizes asked has two optional stops: said apart, never counted as required.
    expect(track.count.optional).toBeGreaterThan(0);
    expect(track.countWords).toMatch(/^Set up · \d+ of \d+ done · \d+ optional$/);
  });

  it("the menu's places are a function of the stop's key: the draw is Tee times, publish and the rooms are Set up", () => {
    const track = trackOf(medal());
    const place = (key: string) => track.steps.find((s) => s.key === key)!.phase;
    expect(place("setup-draw")).toBe("draw");
    expect(place("setup-publish")).toBe("setup");
    expect(place("setup-details")).toBe("setup");
    expect(place("round-r1")).toBe("day");
    expect(place("final")).toBe("after");
    expect(menuPhaseOf({ key: "winners", group: "finish" })).toBe("after");
  });

  it("WA-41: nothing reads To do under a lock; an optional stop whose window shut reads Not used", () => {
    const f = launched(medal({ rounds: [round({ id: "r1", position: 0, hasResult: true }), round({ id: "r2", position: 1 })] }));
    const track = trackOf(f, { board: BOARD }, "2026-11-28");
    for (const s of track.steps) if (s.optional) expect(s.state, s.key).not.toBe("todo");
    expect(track.steps.some((s) => s.state === "not-used" || s.state === "locked")).toBe(true);
  });

  it("A6: Upcoming is not Live, offers no Suspend play, and the layout is told so (playStepFor)", () => {
    const upcoming = eventNextOfFacts(launched(medal()), {}, "2026-11-20")!;
    expect(upcoming.phase).toBe("upcoming");
    expect(upcoming.phaseWord).not.toMatch(/live/i);
    expect(playStepFor(upcoming)).toBe("not-in-play");
    const live = eventNextOfFacts(launched(medal({ rounds: [round({ id: "r1", position: 0, hasResult: true }), round({ id: "r2", position: 1 })] })), { board: BOARD }, "2026-11-28")!;
    expect(live.phase).toBe("live");
    expect(playStepFor(live)).toBe("live");
    expect(playStepFor(null)).toBeNull();
  });

  it("a finished event has no Now, every stop is Done or Not used, and the menu still marks a place", () => {
    const done = ALL_CELLS.find((c) => c.family === "stroke" && c.phase === "complete")!;
    const track = trackFrom(eventNext({ status: done.status, facts: done.next, today: CELL_TODAY, day })!, done.status);
    expect(track.now).toBeNull();
    expect(track.steps.every((s) => s.state === "done" || s.state === "not-used")).toBe(true);
    expect(track.current).toBe(track.steps.length - 1);
  });

  it("a refused Now marks its menu place held, and says so", () => {
    const real = tournamentStatus(medal());
    const status = { ...real, nextAction: { ...real.nextAction!, enabled: false, disabledBecause: "Nobody is entered yet.", wayOut: { says: "Open Players", href: "/registration" } } };
    const next = eventNext({ status, facts: nextFactsOf(medal()), today: TODAY, day })!;
    expect(next.job.key).toBe("publish");
    expect(next.job.enabled).toBe(false);
    const track = trackFrom(next, status);
    expect(track.phases.find((p) => p.steps.includes(track.steps[track.current]))!.state).toBe("held");
  });

  it("a casual round has no stepper", () => {
    expect(trackOfFacts(FAMILY_FIXTURES.casual())).toBeNull();
  });

  it("the track decides nothing: it holds no judgement of its own", () => {
    const src = readSource("src/lib/domain/lifecycle-track.ts");
    // It reads the machine's steps and the job no more: no second computation of what is next.
    expect(src).not.toMatch(/\btournamentJob\(|\bopenTournamentJob\(|\.setup\.steps|\.nextAction\b.*\bcurrent\b/);
    expect(src).toMatch(/trackFrom\(next: EventNext/);
  });
});

/* ---------------------------------------------------------- no switch at all */

describe("there is no switch: the track is drawn for every event home (Golf Product Lead, 10 Dec 2026)", () => {
  it("the module exports no switch and no query gate for the track", async () => {
    const mod: Record<string, unknown> = await import("../lifecycle-track");
    expect(Object.keys(mod)).not.toContain("LIFECYCLE_STEPPER_ON");
    expect(Object.keys(mod)).not.toContain("stepperShown");
    // CONTROL: the module is read, so an absence above is the module's and not an empty import.
    expect(Object.keys(mod)).toContain("trackFrom");
  });

  it("the layout draws the track from the one answer for any event, asking no query and no owner for it", () => {
    const layout = readSource("src/app/(app)/layout.tsx");
    expect(layout).toContain("const next = event && roundState && told ? await eventNextFor(event.id, roundState.today) : null;");
    // ...and DRAWN for every ORGANIZER's view only: a player, or an organizer Viewing as Player, sees no stepper (F5), so none of its
    // stops offers a room the player may not open (CI, 10 Dec: Viewing as Player still offered Rounds & formats through the track's
    // Play stops). The menu still follows the track for every role (CI, 11 Dec: a player's Team cup door must move beside the board).
    // The screens shown change the WORDS while play is suspended (`nextOnHome`, the new Home's own card), never whether there is a track.
    expect(layout).toContain('const track = next && told ? trackFrom(merges.has("home") ? nextOnHome(next) : next, told.status) : null;');
    expect(layout).toContain('const trackDrawn = track && session.viewRole !== "player" && !session.openEventDeleted ? track : null;');
    expect(layout).toContain("{trackDrawn && <LifecycleStepperLazy key={`track-${session.eventId}`} track={trackDrawn} press={press} />}");
    expect(layout).toContain("lifecycleNav(flatSections, track,");
    expect(layout).not.toMatch(/stepperShown|LIFECYCLE_STEPPER_ON|menuPreview|preview=\{/);
    // The building rooms are still asked of the query, with the owner told (never shown in production).
    expect(layout).toContain('mergesShown(asked.get("x-search") ?? "", { owner: isOwner(session.email) })');
  });

  it("is open on the event home and nowhere else: Event details is folded to one line too", () => {
    expect(stepperOpenOn("/dashboard")).toBe(true);
    expect(stepperOpenOn("/event")).toBe(false);
    expect(stepperOpenOn("/entry")).toBe(false);
  });

  it("a card handed no job presses nothing: there is no second contract (B5)", () => {
    const st = tournamentStatus(launched(medal({ rounds: [r1({ hasResult: true }), r2()] })));
    expect(st.nextAction, "CONTROL: the machine has a next action to press").not.toBeNull();
    expect(cardPressOf(st.nextAction, null)).toEqual({ kind: "none", text: "" });
  });
});

describe("the dashboard's button follows the job for everyone (the PM, 10 Nov)", () => {
  it("the dashboard hands its card the job unconditionally", () => {
    const page = readSource("src/app/(app)/dashboard/page.tsx");
    expect(page).toMatch(/const next = await eventNextFor\(session\.eventId, state\.today\);/);
    expect(page).toMatch(/<LifecycleBar[\s\S]*?next=\{next \? viewOf\(next\) : null\}/);
    expect(page, "the dashboard's job is behind the stepper's switch again").not.toMatch(/stepperShown/);
    // CONTROL: the matcher sees the switched version this file once had.
    expect("const job = stepperShown(x) ? await openTournamentJob(session.eventId, state.today) : undefined;").toMatch(/stepperShown/);
  });

  it("a live tournament never offers Complete as the card's button", () => {
    const day1 = launched(medal({ rounds: [r1({ hasResult: true }), r2()] }));
    const st = tournamentStatus(day1);
    expect(st.nextAction?.kind, "CONTROL: the machine itself offers Complete here").toBe("complete");
    for (const over of [{ board: board() }, { board: board(), disputed: 1 }, { board: board({ started: 24, certified: 24 }) }, {}]) {
      const job = tournamentJob(jobFacts(day1, over), "2026-11-28", day)!;
      const press = cardPressOf(st.nextAction, job);
      expect(press.kind === "move" && press.action.kind === "complete", `${job.key}: Complete is the card's button while live`).toBe(false);
    }
  });
});

describe("ending early: behind More, while golf remains to be played (the PM, 10 Nov)", () => {
  const offered = (f: TournamentFacts, over: Partial<TournamentJobFacts> = {}, today = TODAY) => {
    const st = tournamentStatus(f);
    return endEarlyOf(st, tournamentJob(jobFacts(f, over), today, day));
  };

  it("offered before the first card, with cards still out, and between rounds — the machine's own Complete", () => {
    const before = launched(medal());
    expect(offered(before)).toEqual(tournamentStatus(before).nextAction);
    const day1 = launched(medal({ rounds: [r1({ hasResult: true }), r2()] }));
    expect(offered(day1, { board: board() }, "2026-11-28")).toEqual(tournamentStatus(day1).nextAction);
    const between = launched(medal({ rounds: [r1({ hasResult: true, closed: true }), r2()] }));
    const early = offered(between);
    expect(early).toEqual(tournamentStatus(between).nextAction);
    // Its confirm names the round nobody has played (`completingCheckFor`).
    expect(early?.asks).toMatch(/Round 2/);
  });

  it("every card in Round 1 with Round 2 still to play: still offered; with no round left to play: not", () => {
    const allIn = launched(medal({ rounds: [r1({ hasResult: true }), r2()] }));
    expect(offered(allIn, { board: board({ started: 24, certified: 24 }) }, "2026-11-28")).not.toBeNull();
    const oneRound = launched(facts({ rounds: [r1({ hasResult: true })] }));
    const job = tournamentJob(jobFacts(oneRound, { board: board({ started: 12, certified: 12, total: 12 }) }), "2026-11-28", day)!;
    expect(job.key).toBe("close");
    expect(endEarlyOf(tournamentStatus(oneRound), job), "closing the round is the job; then Complete is the button").toBeNull();
  });

  it("never once play is over (Complete is the card's one filled button) or completed", () => {
    const over = playedOut(medal());
    const job = tournamentJob(jobFacts(over), TODAY, day)!;
    expect(cardPressOf(tournamentStatus(over).nextAction, job)).toMatchObject({ kind: "move", action: { kind: "complete" } });
    expect(endEarlyOf(tournamentStatus(over), job)).toBeNull();
    const done = completed(medal());
    expect(endEarlyOf(tournamentStatus(done), tournamentJob(jobFacts(done), TODAY, day))).toBeNull();
  });

  it("refused as Complete is refused: the same refusal and way out", () => {
    const nothing = launched(medal());
    const early = offered(nothing)!;
    expect(early.enabled).toBe(false);
    expect(early.disabledBecause).toBe(tournamentStatus(nothing).refusals.complete);
  });
});

/* ------------------------------------------- the dashboard is never a dead end */

describe("the card always has the press the tournament needs (found by #1081's round)", () => {
  it("results in on a tournament never launched, with a dispute and cards out: Launch is the button AND the home's first line", () => {
    // Set up, Round 1 already being scored a day ago, a result disputed (D2, D5). The home used to put
    // "Settle it" and the cards first by their earlier day, and its "Launch tournament" line sent the
    // secretary to a dashboard whose one button was "Settle it": nothing there launched it.
    const played = medal({ rounds: [r1({ hasResult: true }), r2()] });
    const t = jobFacts(played, { board: board({ day: "2026-11-19" }), disputed: 1 });
    expect(t.status.step, "CONTROL: still setting up").toBe("setting-up");
    expect(t.status.underWayUnlaunched).toBe(true);
    const job = tournamentJob(t, TODAY, day)!;
    expect(job.key).toBe("launch");
    expect(cardPressOf(t.status.nextAction, job)).toMatchObject({ kind: "move", action: { kind: "launch" } });
    const home = whatsNextLegacy({ tournaments: [t], today: TODAY, locale: "en-GB" });
    expect(home.map((j) => j.key)).toEqual(["launch", "settle", "cards"]);
  });

  it("a live tournament with no playing round has no golf left: the machine's Complete is the card's button", () => {
    const t = jobFacts(launched(facts({ rounds: [] })));
    expect(t.status.step, "CONTROL: the machine calls it live").toBe("live");
    expect(t.status.nextAction?.kind, "CONTROL: and offers Complete").toBe("complete");
    const job = tournamentJob(t, TODAY, day)!;
    expect(job.moves, "Play is under way with no button and no More: nothing completes it").toBe(true);
    expect(cardPressOf(t.status.nextAction, job)).toMatchObject({ kind: "move", action: { kind: "complete" } });
    expect(endEarlyOf(t.status, job), "nothing to end early: Complete is the button").toBeNull();
    // CONTROL: one round still to play keeps Complete off the card.
    const one = jobFacts(launched(facts({ rounds: [r1()] })));
    expect(tournamentJob(one, TODAY, day)!.moves).toBe(false);
  });
});
