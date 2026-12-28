import { describe, it, expect } from "vitest";
import { whatsNextLegacy, tournamentJob, JOB_SCREENS, isJobScreen, LAUNCH_AHEAD_DAYS, RESULTS_READY_DAYS, TEE_SHEET_AHEAD_DAYS, type TournamentJobFacts } from "../needs-you-now";
import { whatsNext, nextLineOf, lineDue, resultsReadyShare, SHARE_HREF, PRESS_DOOR_HREF } from "../needs-you-now";
import { eventNext } from "../event-next";
import { ALL_CELLS, TODAY as CELL_TODAY, day as cellDay, cellOf } from "./event-next-fixtures";
import { addDays, shortDate } from "../round-dates";
import { GIVE_STROKES } from "../committee-figure";
import { tournamentStatus, type TournamentFacts } from "../tournament-status";
import { FAMILIES, FAMILY_FIXTURES, completed, facts, launched, playedOut, round } from "./tournament-facts-fixtures";

/**
 * THE SECRETARY'S HOME, ITS LINES (2026-10-24). For each kind of job, a state
 * where it MUST appear and one where it must NOT — a list that shows every job
 * all the time passes the first half of every case, and a list that shows none
 * passes the second, so each case is both.
 *
 * The facts are handed in exactly as the service reads them off the screens'
 * own functions; this pins only the wording, the conditions and the order.
 */

const TODAY = "2026-10-21"; // a Wednesday
const LOCALE = "en-GB";

/**
 * The machine's answer for a tournament, as the service hands it over:
 * `tournamentStatus` of the facts. Built from facts, never written by hand, so
 * a line cannot pass on a status the machine would never give.
 */
const told = (f: TournamentFacts) => ({ status: tournamentStatus(f), startOn: f.startOn, endOn: f.endOn });

/** A live medal in the middle of its round: the machine's next action is Complete, which is not a job yet. */
const quiet = (over: Partial<TournamentJobFacts> = {}): TournamentJobFacts => ({
  eventId: "e1",
  name: "zz-sechome Autumn Medal",
  awaitingApproval: 0,
  entriesClose: "",
  nextSheet: null,
  board: null,
  ...told(launched(facts({ rounds: [round({ id: "r1", position: 0, hasResult: true })] }))),
  ...over,
});

/** Every round played and closed: Play over. */
const ended = (f: TournamentFacts = facts()) => told(playedOut(f));

const board = (over: Partial<NonNullable<TournamentJobFacts["board"]>> = {}): NonNullable<TournamentJobFacts["board"]> => ({
  round: "Round 2",
  day: TODAY,
  closed: false,
  unit: "cards",
  started: 12,
  certified: 8,
  total: 12,
  ...over,
});

const jobs = (...t: TournamentJobFacts[]) => whatsNextLegacy({ tournaments: t, today: TODAY, locale: LOCALE });
const keys = (...t: TournamentJobFacts[]) => jobs(...t).map((j) => j.key);

describe("what's next: one line per job, only when it is a job", () => {
  it("CONTROL: a tournament waiting on nothing has no line", () => {
    expect(jobs(quiet())).toEqual([]);
  });

  it("entries awaiting approval: said with the closing day, and not when none are waiting", () => {
    const [j] = jobs(quiet({ awaitingApproval: 3, entriesClose: "2026-10-23" }));
    expect(j.text).toBe("Entries close Fri 23 Oct · 3 entries awaiting approval");
    expect(j.href).toBe("/registration");
    expect(j.due).toBe("2026-10-23");
    expect(jobs(quiet({ awaitingApproval: 1 }))[0].text).toBe("1 entry awaiting approval");
    // A deadline already gone is not "closes"; the entries still wait.
    expect(jobs(quiet({ awaitingApproval: 2, entriesClose: "2026-10-01" }))[0].text).toBe("2 entries awaiting approval");
    // The deadline day itself is open until midnight at the club.
    expect(jobs(quiet({ awaitingApproval: 2, entriesClose: TODAY }))[0].text).toMatch(/^Entries close Wed 21 Oct/);
    expect(keys(quiet({ awaitingApproval: 0, entriesClose: "2026-10-23" }))).toEqual([]);
  });

  it("an unpublished tee sheet for a round coming up — not a published one, a past one, or one a month off", () => {
    const sheet = (day: string, published = false) => quiet({ nextSheet: { round: "Round 1", day, published } });
    const [j] = jobs(sheet("2026-10-24"));
    expect(j.text).toBe("Round 1 tee sheet for Sat 24 Oct is not published");
    expect(j.href).toBe("/foursomes");
    expect(keys(sheet("2026-10-24", true))).toEqual([]);
    expect(keys(sheet("2026-10-20"))).toEqual([]);
    expect(keys(sheet(addDays(TODAY, TEE_SHEET_AHEAD_DAYS)))).toEqual(["tee-sheet"]);
    expect(keys(sheet(addDays(TODAY, TEE_SHEET_AHEAD_DAYS + 1)))).toEqual([]);
    expect(keys(quiet({ nextSheet: { round: "Round 1", day: "", published: false } }))).toEqual([]);
  });

  it("cards in, counted in the board's own unit, once the round is being played (the panel, 9 Nov)", () => {
    const [j] = jobs(quiet({ board: board() }));
    expect(j.text).toBe("Round 2 · 8 of 12 cards in");
    expect(j.href).toBe("/entry");
    expect(j.action).toBe("Open score entry");
    // A scramble counts sides.
    expect(jobs(quiet({ board: board({ unit: "sides", total: 8, certified: 7 }) }))[0].text).toBe("Round 2 · 7 of 8 sides in");
    // The round closed, a knockout's ties or a round scored by hand: no line.
    expect(keys(quiet({ board: board({ closed: true }) }))).toEqual([]);
    expect(keys(quiet({ board: board({ unit: "ties" }) }))).toEqual([]);
    expect(keys(quiet({ board: board({ unit: "manual" }) }))).toEqual([]);
    // Before its day, with nobody out, nobody is late.
    expect(keys(quiet({ board: board({ day: "2026-10-25", started: 0, certified: 0 }) }))).toEqual([]);
    // On its day with nobody started yet, the whole field is still out.
    expect(jobs(quiet({ board: board({ started: 0, certified: 0 }) }))[0].text).toBe("Round 2 · 0 of 12 cards in");
  });

  it("every card in and the round still open: closing it is the job, and it opens that round", () => {
    const [j] = jobs(quiet({ board: board({ roundId: "r2", certified: 12 }) }));
    expect(j.key).toBe("close");
    expect(j.text).toBe("Round 2 · all 12 cards in");
    expect(j.action).toBe("Close Round 2");
    expect(j.href).toBe("/stages");
    expect(j.roundId).toBe("r2");
    // CONTROL: a card still out is the cards job, not the close.
    expect(keys(quiet({ board: board({ certified: 11 }) }))).toEqual(["cards"]);
    // An empty board (nobody to card) closes nothing.
    expect(keys(quiet({ board: board({ total: 0, certified: 0, started: 0 }) }))).toEqual([]);
  });

  it("a disputed result comes before the cards it holds up, and is said when there is no board", () => {
    expect(keys(quiet({ disputed: 1, board: board() }))).toEqual(["settle", "cards"]);
    const [j] = jobs(quiet({ disputed: 2 }));
    expect(j.text).toBe("2 disputed results to settle");
    expect(j.action).toBe("Settle it");
    expect(j.href).toBe("/entry");
    expect(keys(quiet({ disputed: 0 }))).toEqual([]);
  });

  it("results not released: only when play is over and the tournament is not completed", () => {
    const [j] = jobs(quiet(ended()));
    expect(j.key).toBe("results");
    expect(j.text).toBe("Every round closed · results not released");
    expect(j.href).toBe("/dashboard");
    // The dashboard's own button, in its own words.
    expect(j.action).toBe("Make results final");
    // Golf still being played: Complete is the dashboard's next action, and not a job.
    expect(quiet().status.nextAction?.kind).toBe("complete");
    expect(keys(quiet())).toEqual([]);
    // Completed: nothing.
    expect(keys(quiet(told(completed(facts()))))).toEqual([]);
  });
});

/**
 * THE TOURNAMENT'S OWN JOB IS THE MACHINE'S NEXT ACTION (state machine PR 6,
 * J15) — with its refusal, so the home never offers what the dashboard
 * refuses.
 */
describe("what's next: each tournament's next action, as the machine gives it", () => {
  it("D3: every round closed with a card still to sign off — the refusal and its way out, never Complete", () => {
    const pending = ended(facts({ review: { pendingConfirmations: 1, disputed: 0 } }));
    expect(pending.status.nextAction?.enabled).toBe(false);
    const [j] = jobs(quiet(pending));
    expect(j.key).toBe("results");
    expect(j.text).toBe(pending.status.refusals.complete);
    expect(j.text).toMatch(/signed off/);
    expect(j.action).toBe("Open Score entry");
    expect(j.href).toBe("/entry");
    // CONTROL: the same tournament with the card signed off offers Complete.
    expect(jobs(quiet(ended()))[0].action).toBe("Make results final");
  });

  it("D3: every round closed with nothing scored — refused, as the dashboard refuses it", () => {
    const empty = told({ ...launched(facts()), rounds: [round({ id: "r1", position: 0, closed: true })] });
    expect(empty.status.step).toBe("play-over");
    const [j] = jobs(quiet(empty));
    expect(j.text).toBe(empty.status.refusals.complete);
    expect(j.href).toBe("/entry");
  });

  it("D3k: a knockout whose Final is decided reaches the home — no Bracket Stage is ever closed", () => {
    const ko = ended(FAMILY_FIXTURES.knockout());
    const [j] = jobs(quiet(ko));
    expect(j.key).toBe("results");
    expect(j.text).toBe("Final decided · results not released");
    expect(j.action).toBe("Make results final");
    // CONTROL: its Final not yet decided — still being played, no line.
    const f = playedOut(FAMILY_FIXTURES.knockout());
    const undecided = told({ ...f, knockout: { ...f.knockout!, draws: f.knockout!.draws.map((d) => ({ ...d, finalDecided: false })) } });
    expect(undecided.status.step).toBe("live");
    expect(keys(quiet(undecided))).toEqual([]);
  });

  it("launch: within the fortnight before the first day, ready or refused in place", () => {
    const soon = told(facts({ startOn: "2026-10-24", endOn: "2026-10-24" }));
    const [j] = jobs(quiet(soon));
    expect(j.key).toBe("launch");
    expect(j.text).toBe("Starts Sat 24 Oct · ready to publish");
    expect(j.action).toBe("Publish to players");
    expect(j.href).toBe("/dashboard");
    expect(j.due).toBe("2026-10-24");
    // The fortnight is the tee sheet's: the last day in, the day after out.
    const on = (d: string) => keys(quiet(told(facts({ startOn: d, endOn: d }))));
    expect(on(addDays(TODAY, LAUNCH_AHEAD_DAYS))).toEqual(["launch"]);
    expect(on(addDays(TODAY, LAUNCH_AHEAD_DAYS + 1))).toEqual([]);
    // Dates gone by unlaunched are the Tournaments list's "Dates passed", not a job.
    expect(on("2026-10-01")).toEqual([]);
    // Undated: not a job until it has a day.
    expect(keys(quiet(told(facts({ startOn: "", endOn: "" }))))).toEqual([]);
  });

  it("launch refused: the refusal said, and the way out pressed when it is a job's screen", () => {
    const nobody = told(facts({ confirmed: 0, startOn: "2026-10-24", endOn: "2026-10-24" }));
    expect(nobody.status.nextAction?.enabled).toBe(false);
    const [j] = jobs(quiet(nobody));
    expect(j.text).toBe(`Starts Sat 24 Oct · ${nobody.status.refusals.launch}`);
    expect(j.href).toBe("/registration");
    expect(j.action).toBe(nobody.status.nextAction?.wayOut?.says);
    // A way out on a screen no job opens (Tournament details): the dashboard, which says it in place.
    const undated = told(facts({ dated: false, startOn: "2026-10-24", endOn: "2026-10-24" }));
    expect(undated.status.nextAction?.wayOut?.href).toBe("/event");
    const [u] = jobs(quiet(undated));
    expect(u.href).toBe("/dashboard");
    expect(u.action).toBe("Finish setting up");
  });

  it("results in on a tournament never launched is a launch job at once, whatever its dates (D2, D5)", () => {
    const played = told(facts({ startOn: "2026-12-24", endOn: "2026-12-24", rounds: [round({ id: "r1", position: 0, hasResult: true })] }));
    expect(played.status.underWayUnlaunched).toBe(true);
    const [j] = jobs(quiet(played));
    expect(j.key).toBe("launch");
    expect(j.text).toBe("Results are in · not published");
    expect(j.action).toBe("Publish to players");
  });

  it("live: the next round's draw is the job when it is the machine's next action", () => {
    const rr = (r2: number) =>
      told(
        launched(
          facts({
            rounds: [
              round({ id: "r1", position: 0, type: "Round Robin", format: "Match Play", drawsPairings: true, matches: 6, hasResult: true, closed: true, teeSheetSaved: null }),
              round({ id: "r2", position: 1, type: "Round Robin", format: "Match Play", drawsPairings: true, matches: r2, teeSheetSaved: null }),
            ],
          }),
        ),
      );
    const [j] = jobs(quiet(rr(0)));
    expect(j.key).toBe("draw");
    expect(j.action).toBe("Generate Round 2 pairings");
    expect(j.href).toBe("/stages");
    expect(keys(quiet(rr(6)))).toEqual([]);
  });

  it("live league: the next week's day is the job when the next week has none", () => {
    const league = FAMILY_FIXTURES.league();
    const undated = told(launched({ ...league, rounds: league.rounds.map((r, i) => (i === 0 ? { ...r, scheduled: false } : r)) }));
    expect(undated.status.nextAction?.kind).toBe("schedule");
    const [j] = jobs(quiet(undated));
    expect(j.key).toBe("schedule");
    expect(j.action).toBe(undated.status.nextAction?.label);
    expect(j.href).toBe("/stages");
    expect(keys(quiet(told(launched(league))))).toEqual([]);
  });
});

describe("what's next: in the order the jobs fall due", () => {
  it("a late round's cards first, then today's, then the days ahead in date order", () => {
    const order = jobs(
      quiet({ eventId: "a", awaitingApproval: 2, entriesClose: "2026-10-30" }),
      quiet({ eventId: "b", nextSheet: { round: "Round 1", day: "2026-10-24", published: false } }),
      quiet({ eventId: "c", board: board({ day: "2026-10-19" }) }),
      quiet({ eventId: "d", ...ended() }),
    ).map((j) => `${j.eventId}:${j.key}`);
    expect(order).toEqual(["c:cards", "d:results", "b:tee-sheet", "a:entries"]);
  });

  it("on the same day, the job earlier in a tournament's life comes first", () => {
    expect(keys(quiet({ awaitingApproval: 1, board: board(), ...ended() }))).toEqual(["entries", "cards", "results"]);
  });
});

/**
 * SETTING UP, THE ONE BUTTON IS LAUNCH (the Tournament Director, 16 Nov). Giving strokes to a player with
 * no index does not hold a launch, and under Rule 3.3b(4) its deadline is the round's first card — so
 * it stays a line on the home, due on its round's day, and the tournament's button is Launch, inside the
 * fortnight and beyond it. Before this the strokes line was the button both ways: first on the tie
 * (strokes ranked before launch) and alone outside the fortnight (the home has no launch line there).
 */
describe("setting up, the button is Launch, and Give strokes stays on the home", () => {
  const medal = (startOn: string) => ({ ...FAMILY_FIXTURES.stroke(), startOn, endOn: startOn });
  const needing = (dayOf: string) => ({ roundId: "r1", round: "Round 1", day: dayOf, count: 3 });
  const one = (t: TournamentJobFacts) => tournamentJob(t, TODAY, (iso) => shortDate(iso, LOCALE));

  it("inside the fortnight, Round 1 on the first day: the home lists Launch then strokes, and the button is Launch", () => {
    const first = addDays(TODAY, 3);
    const t = quiet({ ...told(medal(first)), strokes: needing(first) });
    expect(t.status.nextAction?.kind).toBe("launch");
    expect(keys(t)).toEqual(["launch", "strokes"]);
    const job = one(t)!;
    expect(job.key).toBe("launch");
    expect(job.action).toBe(t.status.nextAction?.label);
    expect(job.moves).toBe(true);
  });

  it("beyond the fortnight: the home lists only the strokes line, and the button is still Launch", () => {
    const first = addDays(TODAY, LAUNCH_AHEAD_DAYS + 16);
    const t = quiet({ ...told(medal(first)), strokes: needing(first) });
    expect(jobs(t).map((j) => [j.key, j.action])).toEqual([["strokes", GIVE_STROKES]]);
    const job = one(t)!;
    expect(job.key).toBe("launch");
    expect(job.action).toBe(t.status.nextAction?.label);
  });

  it("a refused launch is still the button, refused in place with the machine's words", () => {
    const first = addDays(TODAY, LAUNCH_AHEAD_DAYS + 16);
    const t = quiet({ ...told({ ...medal(first), confirmed: 0 }), strokes: needing(first) });
    const job = one(t)!;
    expect(job.key).toBe("launch");
    expect(job.enabled).toBe(false);
    expect(job.disabledBecause).toBe(t.status.nextAction?.disabledBecause);
  });

  /**
   * AN UNDATED NET ROUND (QA's NO-GO on b9131234, 16 Nov): a round with no day yet was due TODAY, so with
   * the first day ahead it outranked Launch (due on the first day) and became the setting-up button.
   * It is due no earlier than the first day now, ties Launch there, and `JOB_ORDER` puts Launch first.
   */
  const undated = { roundId: "r2", round: "Round 2", day: "", count: 1 };

  it("an UNDATED net round inside the fortnight: the button is Launch, and the home lists Launch before strokes", () => {
    const first = addDays(TODAY, 3);
    const t = quiet({ ...told(medal(first)), strokes: undated });
    expect(t.status.nextAction?.kind).toBe("launch");
    expect(keys(t)).toEqual(["launch", "strokes"]);
    expect(one(t)!.key).toBe("launch");
    expect(one(t)!.action).toBe(t.status.nextAction?.label);
  });

  it("an UNDATED net round beyond the fortnight: the home keeps the strokes line, the button is Launch", () => {
    const first = addDays(TODAY, LAUNCH_AHEAD_DAYS + 16);
    const t = quiet({ ...told(medal(first)), strokes: undated });
    expect(jobs(t).map((j) => [j.key, j.action])).toEqual([["strokes", GIVE_STROKES]]);
    expect(one(t)!.key).toBe("launch");
  });

  it("a league's later week, net and undated, beyond the fortnight: the button is Launch", () => {
    const first = addDays(TODAY, LAUNCH_AHEAD_DAYS + 16);
    const league = { ...FAMILY_FIXTURES.league(), startOn: first, endOn: addDays(first, 21) };
    const t = quiet({ ...told(league), strokes: { roundId: "w2", round: "Week 2", day: "", count: 1 } });
    expect(t.status.step).toBe("setting-up");
    expect(one(t)!.key).toBe("launch");
  });

  it("an undated net round with no first day either: the button is Launch (both due today, Launch first on the tie)", () => {
    const t = quiet({ ...told({ ...medal(""), endOn: "" }), strokes: undated });
    // The home waits for dates before it lists a launch, so it holds the strokes line alone.
    expect(keys(t)).toEqual(["strokes"]);
    expect(one(t)!.key).toBe("launch");
  });

  it("CONTROL: launched, the first day come, an undated net round is due today and IS the button", () => {
    const t = quiet({ ...told(launched(medal(TODAY))), strokes: undated });
    expect(jobs(t).find((j) => j.key === "strokes")?.due).toBe(TODAY);
    expect(one(t)!.key).toBe("strokes");
  });

  it("CONTROL: once launched, the same strokes line IS the button — the job can be chosen, it is only not chosen over Launch", () => {
    const first = addDays(TODAY, 3);
    const t = quiet({ ...told(launched(medal(first))), strokes: needing(first) });
    const job = one(t)!;
    expect(job.key).toBe("strokes");
    expect(job.action).toBe(GIVE_STROKES);
  });
});

describe("a job's button goes only to a job's screen", () => {
  it("every line points at a screen on the list enterTournament honours", () => {
    const all = jobs(
      quiet({ awaitingApproval: 1, nextSheet: { round: "Round 1", day: "2026-10-22", published: false }, board: board(), ...ended() }),
    );
    expect(all.map((j) => j.key).sort()).toEqual(["cards", "entries", "results", "tee-sheet"]);
    for (const j of all) expect(JOB_SCREENS).toContain(j.href);
  });

  it("in every family, at every step, ready or refused, the machine's job opens a job's screen", () => {
    let seen = 0;
    for (const family of FAMILIES) {
      const base = { ...FAMILY_FIXTURES[family](), startOn: "2026-10-24", endOn: "2026-10-24" };
      const variants: TournamentFacts[] = [
        base,
        { ...base, confirmed: 0 },
        { ...base, dated: false },
        launched(base),
        playedOut(base),
        playedOut({ ...base, review: { pendingConfirmations: 2, disputed: 1 } }),
        completed(base),
      ];
      for (const f of variants) {
        for (const j of jobs(quiet({ eventId: family, ...told(f) }))) {
          seen += 1;
          expect(JOB_SCREENS, `${family} ${j.key}: ${j.href}`).toContain(j.href);
        }
      }
    }
    // CONTROL: the walk produced jobs to check.
    expect(seen).toBeGreaterThan(FAMILIES.length);
  });

  it("CONTROL: anything else is not a job screen", () => {
    for (const bad of ["/access", "https://example.invalid/dashboard", "/dashboard?x=1", "", null, 3]) {
      expect(isJobScreen(bad), String(bad)).toBe(false);
    }
  });
});

/* ---------------------------------------------------------------------------------------------------------------------- */
/*  S3: ONE LINE PER EVENT, FROM eventNext                                                                                  */
/* ---------------------------------------------------------------------------------------------------------------------- */


describe("what's next, S3: one line per event, taken from the event's one job", () => {
  const nextOf = (family: "stroke" | "knockout" | "teamCup" | "league", phase: Parameters<typeof cellOf>[1], over: Partial<NonNullable<ReturnType<typeof cellOf>>["next"]> = {}) => {
    const c = cellOf(family, phase)!;
    return eventNext({ status: c.status, facts: { ...c.next, ...over }, today: CELL_TODAY, day: cellDay })!;
  };
  const line = (n: ReturnType<typeof nextOf>, name = "zz-s3 Medal", due = CELL_TODAY) => nextLineOf({ eventId: "e-" + name, name, next: n, due });

  it("every event has ONE line, saying its name, its phase word and its job; none is a second line for the same event", () => {
    const lines = whatsNext({ events: ALL_CELLS.map((c, i) => ({ eventId: `e${i}`, name: `zz-s3 ${c.family} ${c.phase}`, next: nextOf(c.family, c.phase), due: CELL_TODAY })) });
    const byEvent = new Map<string, number>();
    for (const l of lines) byEvent.set(l.eventId, (byEvent.get(l.eventId) ?? 0) + 1);
    expect([...byEvent.values()].every((n) => n === 1)).toBe(true);
    // A complete event has no line (no share window here); every other event has exactly one.
    expect(lines.length).toBe(ALL_CELLS.filter((c) => c.phase !== "complete").length);
    for (const l of lines) {
      const c = ALL_CELLS.find((x) => `zz-s3 ${x.family} ${x.phase}` === l.eventName)!;
      expect(l.text, l.eventName).toBe(nextOf(c.family, c.phase).job.text);
      expect(l.phaseWord, l.eventName).toBe(nextOf(c.family, c.phase).phaseWord);
    }
  });

  it("an event that is waiting is a QUIET line: its words, no button, no place to go", () => {
    const l = line(nextOf("stroke", "upcoming"))!;
    expect(l.key).toBe("waiting");
    expect([l.quiet, l.action, l.href]).toEqual([true, null, null]);
    expect(l.text).toMatch(/tees off .* · nothing to do until then$/);
    expect(l.phaseWord).toBe("Upcoming");
  });

  it("a job with a door has ONE button, and the button enters that event at a place the guard allows", () => {
    for (const c of ALL_CELLS) {
      const l = line(nextOf(c.family, c.phase));
      if (!l || !l.action) continue;
      expect(l.quiet, `${c.family} ${c.phase}`).toBe(false);
      expect(isJobScreen(l.href), `${c.family} ${c.phase}: ${l.href}`).toBe(true);
    }
  });

  it("a press door (Publish, Make results final) enters the event with its dialog open (?job=), and nothing else does", () => {
    const ready = line(nextOf("stroke", "ready"))!;
    expect(ready.key).toBe("publish");
    expect(ready.href).toBe(PRESS_DOOR_HREF.publish);
    expect(ready.href).toBe("/dashboard?job=publish");
    const over = line(nextOf("stroke", "play-over"))!;
    expect(over.key).toBe("final");
    expect(over.href).toBe("/dashboard?job=final");
  });

  it("a results-final event is a line (prizes to award); a complete one is none, bar its share window", () => {
    const rf = nextOf("stroke", "results-final");
    expect(line(rf)?.key).toBe("award");
    const done = nextOf("stroke", "complete");
    expect(line(done)).toBeNull();
    const shared = nextOf("stroke", "complete", { share: resultsReadyShare("2026-11-02", CELL_TODAY) });
    const l = line(shared)!;
    expect([l.key, l.action, l.href]).toEqual(["share", "Share the results", SHARE_HREF]);
  });

  it("lines are ordered by the day they fall due, a job before a wait on the same day, then by name", () => {
    const wait = nextOf("stroke", "upcoming");
    const job = nextOf("stroke", "ready");
    const lines = whatsNext({
      events: [
        { eventId: "z", name: "zz-s3 Zed", next: wait, due: "2026-11-09" },
        { eventId: "b", name: "zz-s3 Bee", next: wait, due: "2026-11-03" },
        { eventId: "a", name: "zz-s3 Aye", next: job, due: "2026-11-03" },
        { eventId: "y", name: "zz-s3 Why", next: job, due: "2026-11-05" },
      ],
    });
    expect(lines.map((l) => l.eventName)).toEqual(["zz-s3 Aye", "zz-s3 Bee", "zz-s3 Why", "zz-s3 Zed"]);
  });

  it("a refused job offers its way out, never the press that would be refused", () => {
    const n = nextOf("stroke", "play-over");
    const refused = { ...n, job: { ...n.job, enabled: false, refusal: "1 result is still waiting to be signed off", wayOut: { says: "Open Score entry", href: "/entry" } } };
    const l = line(refused)!;
    expect([l.action, l.href]).toEqual(["Open Score entry", "/entry"]);
    // CONTROL: with no way out that a door may open, it is a quiet line.
    const stuck = { ...refused, job: { ...refused.job, wayOut: null } };
    expect([line(stuck)!.action, line(stuck)!.quiet]).toEqual([null, true]);
  });

  it("the due day: an approval when entries close, a tee sheet on its round's day, a wait on the day it waits for", () => {
    const w = { today: CELL_TODAY, startOn: "2026-11-20", entriesClose: "2026-11-10", nextRoundDay: "2026-11-09", completedOn: "" };
    const upcoming = nextOf("stroke", "upcoming");
    expect(lineDue(upcoming, w)).toBe("2026-11-09");
    expect(lineDue(nextOf("stroke", "ready"), w)).toBe("2026-11-20");
    expect(lineDue(nextOf("stroke", "live"), w)).toBe(CELL_TODAY);
    expect(lineDue(nextOf("stroke", "complete", { share: resultsReadyShare("2026-11-02", CELL_TODAY) }), { ...w, completedOn: "2026-11-02" })).toBe("2026-11-02");
  });
});

describe("what's next, S3: the places a line may enter an event at (`isJobScreen`)", () => {
  it("accepts a room, a round, a #place and the two dialogs; refuses a URL, another query, another room, or a long string", () => {
    for (const ok of ["/dashboard", "/dashboard?job=publish", "/dashboard?job=final", "/dashboard#home-share", "/stages?round=r1#needs-strokes", "/stages?round=r1&open=close", "/entry", "/cup", "/money", "/event"]) {
      expect(isJobScreen(ok), ok).toBe(true);
    }
    for (const bad of ["https://example.invalid/dashboard", "//example.invalid", "/dashboard?job=reopen", "/dashboard?x=1", "/access", "/stages?round=../x", "/stages?open=close", "/stages?round=r1&open=delete", "/stages?round=r1&open=close&x=1", "/dashboard#" + "a".repeat(80), "javascript:alert(1)"]) {
      expect(isJobScreen(bad), bad).toBe(false);
    }
  });
});

describe("what's next, S3: results are ready, share them (B32, absorbed)", () => {
  it("the window is seven club days and not a day longer; a malformed or future day is none; a reopened event (no day) is none", () => {
    expect(resultsReadyShare(TODAY, TODAY)).toEqual({ text: "Results are ready · share them with the players", href: "/dashboard#home-share" });
    expect(resultsReadyShare(addDays(TODAY, -RESULTS_READY_DAYS), TODAY)).not.toBeNull();
    expect(resultsReadyShare(addDays(TODAY, -RESULTS_READY_DAYS - 1), TODAY)).toBeNull();
    expect(resultsReadyShare("", TODAY)).toBeNull();
    expect(resultsReadyShare(addDays(TODAY, 1), TODAY)).toBeNull();
  });

  it("the tournament's own one button is untouched: a completed one offers Reopen, never share", () => {
    const own = tournamentJob(quiet({ ...told(completed(facts())) }), TODAY, (iso) => shortDate(iso, LOCALE));
    expect(own?.key).toBe("reopen");
  });
});
