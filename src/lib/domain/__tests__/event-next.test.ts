import { describe, expect, it } from "vitest";
import { ACT_WORDS, PHASE_WORDS, STOP_ORDER, STOP_SCOPE, countWords, eventNext, nextOnHome, stopFamilyOf, type EventNext, type EventNextFacts } from "../event-next";
import { tournamentStatus } from "../tournament-status";
import { pressOf } from "../next-press";
import { FAMILIES, FAMILY_FIXTURES, launched } from "./tournament-facts-fixtures";
import { ALL_CELLS, LAUNCHED_LATER_ROUND_UNDATED, CELL_FAMILIES, CELL_PHASES, NOT_CLOSED, TODAY, cellOf, day, notClosed, sheetTakenBack, type Cell } from "./event-next-fixtures";

/**
 * `eventNext`, cell by cell: every phase of four families, the job's precedence, the entries hinge (GP-6),
 * "Not used" after Publish (WA-41) and the finish (WA-10). Worked from the secretary's day (the Golf Product
 * Lead's sequence, 6 Dec 2026), not from the code.
 */
const read = (c: Cell): EventNext => {
  const n = eventNext({ status: c.status, facts: c.next, today: TODAY, day });
  if (!n) throw new Error("no event home for " + c.family);
  return n;
};
const at = (family: (typeof CELL_FAMILIES)[number], phase: (typeof CELL_PHASES)[number]) => {
  const c = cellOf(family, phase);
  if (!c) throw new Error(`no cell ${family} ${phase}`);
  return { c, n: read(c) };
};
const stop = (n: EventNext, key: string) => n.stops.find((s) => s.key === key)!;

describe("every phase says what it is", () => {
  for (const c of ALL_CELLS) {
    it(`${c.family} · ${c.phase}`, () => {
      const n = read(c);
      expect(n.phase).toBe(c.phase);
      expect(n.phaseWord).toBe(PHASE_WORDS[c.phase]);
    });
  }

  it("a casual round has no event home", () => {
    const f = FAMILY_FIXTURES.casual();
    expect(eventNext({ status: tournamentStatus(f), facts: cellOf("stroke", "ready")!.next, today: TODAY, day })).toBeNull();
  });

  it("every family but casual has stops, and casual has none", () => {
    for (const fam of FAMILIES) expect(stopFamilyOf(fam) === null).toBe(fam === "casual");
  });
});

describe("the order of a secretary's day (one table)", () => {
  it("the tee times and the draw come before the one Publish press, which is the last set-up stop", () => {
    for (const [family, order] of Object.entries(STOP_ORDER)) {
      const setup = order.setup;
      expect(setup[setup.length - 1], family).toBe("publish");
      if (setup.includes("draw")) expect(setup.indexOf("draw"), family).toBeLessThan(setup.indexOf("publish"));
      expect(setup.indexOf("entries"), family).toBeLessThan(setup.indexOf("publish"));
      // Flights are made before the draw.
      if (setup.includes("flights")) expect(setup.indexOf("flights"), family).toBeLessThan(setup.indexOf("draw"));
    }
  });

  it("Winners & money comes after Make results final, and Complete is never a stop", () => {
    for (const order of Object.values(STOP_ORDER)) {
      expect(order.finish).toEqual(["final", "winners"]);
    }
    for (const c of ALL_CELLS) expect(read(c).stops.some((s) => /complete/i.test(s.key)), `${c.family} ${c.phase}`).toBe(false);
  });

  it("the drawn stops follow the table, group by group", () => {
    const { n } = at("stroke", "ready");
    expect(n.stops.filter((s) => s.group === "setup").map((s) => s.key)).toEqual(STOP_ORDER.medal.setup.map((k) => `setup-${k}`));
    expect(at("teamCup", "ready").n.stops.some((s) => s.key === "setup-draw")).toBe(false);
    // The machine asks a league for teams only when it needs them; a stop it does not ask is not drawn.
    expect(at("league", "ready").n.stops.some((s) => s.key === "setup-teams")).toBe(false);
  });

  it("a room's label is the sidebar's name for it, never typed here", () => {
    const { n } = at("stroke", "ready");
    expect(stop(n, "setup-entries").label).toBe("Entries");
  });
});

describe("the job: interrupts first, then the first stop not done", () => {
  it("setting up: the entries' closing date is the hinge, and the draw waits for it (GP-6)", () => {
    const { n } = at("stroke", "setting-up");
    expect(n.job.key).toBe("waiting");
    expect(n.job.text).toBe(`Entries close ${day("2026-11-10")} · nothing to do until then`);
    // Nothing is owed, and the way in to the entries is still there: a quiet link, never a press of the event (18 Dec 2026).
    expect(n.job.action).toBe("See entries");
    expect(n.job.door).toEqual({ kind: "go", href: "/registration" });
    expect(n.job.quiet).toBe(true);
    expect(n.stops[n.job.stop].key).toBe("setup-entries");
    expect(stop(n, "setup-draw").state).toBe("todo");
    expect(stop(n, "setup-draw").reason).toBe(`Waits for entries to close ${day("2026-11-10")}.`);
  });

  it("entries open with no closing date: the job is Close entries", () => {
    const { c } = at("stroke", "setting-up");
    const n = eventNext({ status: c.status, facts: { ...c.next, entries: { state: "open", closesOn: "" } }, today: TODAY, day })!;
    expect(n.job.key).toBe("close-entries");
    expect(n.job.action).toBe("Close entries");
    expect(n.job.door).toEqual({ kind: "go", href: "/registration" });
  });

  it("never opened, with a field the secretary added: Entered by the secretary is Done", () => {
    const { c } = at("stroke", "setting-up");
    const n = eventNext({ status: c.status, facts: { ...c.next, entries: { state: "not-opened", closesOn: "" } }, today: TODAY, day })!;
    expect(stop(n, "setup-entries").state).toBe("done");
  });

  it("ready: the one job is the Publish press, and the tee times are done before it", () => {
    const { n } = at("stroke", "ready");
    expect(n.job.key).toBe("publish");
    expect(n.job.action).toBe(ACT_WORDS.publish);
    expect(n.job.door).toEqual({ kind: "press", act: "publish" });
    expect(stop(n, "setup-draw").state).toBe("done");
    expect(stop(n, "setup-publish").state).toBe("now");
    expect(n.now).toBe(n.job.stop);
  });

  it("a refused Publish keeps the machine's refusal word for word, with its way out", () => {
    const { c } = at("stroke", "ready");
    const refused = { ...c.status, nextAction: { ...c.status.nextAction!, enabled: false, disabledBecause: "A round has no course card.", wayOut: { says: "Open Rounds & formats", href: "/stages" } } };
    const n = eventNext({ status: refused, facts: c.next, today: TODAY, day })!;
    expect(n.job.enabled).toBe(false);
    expect(n.job.refusal).toBe("A round has no course card.");
    expect(n.job.wayOut).toEqual({ says: "Open Rounds & formats", href: "/stages" });
  });

  it("an approval waiting outranks every stop, and names Entries", () => {
    const { c } = at("stroke", "ready");
    const n = eventNext({ status: c.status, facts: { ...c.next, awaitingApproval: 2 }, today: TODAY, day })!;
    expect(n.job.key).toBe("entries");
    expect(n.job.interrupt).toBe(true);
    expect(n.stops[n.job.stop].key).toBe("setup-entries");
    expect(n.stops.filter((s) => s.state === "now")).toHaveLength(1);
  });

  it("a dispute outranks the cards it holds up", () => {
    const { c } = at("stroke", "live");
    const n = eventNext({ status: c.status, facts: { ...c.next, disputed: 1 }, today: TODAY, day })!;
    expect(n.job.key).toBe("settle");
    expect(n.job.action).toBe("Settle it");
  });

  it("live: Open score entry with the cards in, then Close Round 1 once every card is in", () => {
    const { n } = at("stroke", "live");
    expect(n.job.key).toBe("cards");
    expect(n.job.text).toBe("Round 1 · 2 of 8 cards in");
    expect(n.job.action).toBe("Open score entry");
    const c = cellOf("stroke", "live")!;
    const all = eventNext({ status: c.status, facts: { ...c.next, board: { ...c.next.board!, certified: 8 } }, today: TODAY, day })!;
    expect(all.job.key).toBe("close");
    expect(all.job.action).toBe(ACT_WORDS.closeRound("Round 1"));
  });

  it("an overdue medal with a card missing is closed, as it always was: the 18 Dec 2026 rulings are a league's", () => {
    const c = cellOf("stroke", "live")!;
    const gone = { ...c.tf, startOn: "2026-11-02", endOn: "2026-11-02", rounds: c.tf.rounds.map((r) => ({ ...r, playedOn: "2026-11-02", scoredOn: "2026-11-02" })) };
    const facts = { ...c.next, startOn: "2026-11-02", endOn: "2026-11-02", rounds: c.next.rounds.map((r) => ({ ...r, day: "2026-11-02" })), board: { ...c.next.board!, day: "2026-11-02", certified: 7 } };
    const n = eventNext({ status: tournamentStatus(gone), facts, today: TODAY, day })!;
    expect(n.job).toMatchObject({ key: "close", text: "Round 1 · 7 of 8 cards in", action: "Close Round 1", door: { kind: "go", href: "/stages?round=r1&open=close" } });
    expect(n.held).toBeNull();
  });

  it("between rounds the board is still the CLOSED round's (the newest with results): Round 2's tee sheet is the job, not 'being played'", () => {
    const c = cellOf("stroke", "between-rounds")!;
    const board = { roundId: "r1", round: "Round 1", day: TODAY, closed: true, unit: "cards" as const, started: 6, certified: 6, total: 6 };
    const n = eventNext({ status: c.status, facts: { ...c.next, board, nextSheet: { ...c.next.nextSheet!, published: false } }, today: TODAY, day })!;
    expect(n.phase).toBe("between-rounds");
    expect(n.job.key).toBe("tee-sheet");
    expect(n.job.action).toBe("Publish Round 2's tee times");
  });

  it("play over: the job is Make results final, refused in place with the machine's words", () => {
    const { n, c } = at("stroke", "play-over");
    expect(n.job.key).toBe("final");
    expect(n.job.action).toBe(ACT_WORDS.final);
    expect(n.job.door).toEqual({ kind: "press", act: "final" });
    const refused = { ...c.status, nextAction: { ...c.status.nextAction!, enabled: false, disabledBecause: "1 result is still waiting to be signed off." } };
    const r = eventNext({ status: refused, facts: c.next, today: TODAY, day })!;
    expect(r.job.refusal).toBe("1 result is still waiting to be signed off.");
  });

  it("exactly one stop is Now in every cell but the end, and none at the end", () => {
    for (const c of ALL_CELLS) {
      const n = read(c);
      expect(n.stops.filter((s) => s.state === "now"), `${c.family} ${c.phase}`).toHaveLength(c.phase === "complete" ? 0 : 1);
    }
  });
});

describe("Upcoming lasts until the club's own day (A6)", () => {
  it("published six days ahead is Upcoming, says when it tees off, and offers no Suspend play", () => {
    for (const fam of CELL_FAMILIES) {
      const { n } = at(fam, "upcoming");
      expect(n.phase, fam).toBe("upcoming");
      expect(n.playStopOffered, fam).toBe(false);
      expect(n.phaseWord, fam).not.toMatch(/live/i);
      expect(n.job.quiet, fam).toBe(true);
      expect(n.job.action, fam).toBeNull();
      expect(n.job.text, fam).toContain("nothing to do until then");
    }
  });

  it("the same event is Live on its own day, in the club's calendar", () => {
    const c = cellOf("stroke", "upcoming")!;
    // The machine is told the day too: it is what says whether golf is being played today (`status.play`).
    const told = (today: string) => eventNext({ status: tournamentStatus({ ...c.tf, today }), facts: c.next, today, day })!;
    const sameDay = told(c.next.rounds[0].day);
    expect(sameDay.phase).toBe("live");
    expect(sameDay.playStopOffered).toBe(true);
    const dayBefore = told("2026-11-08");
    expect(dayBefore.phase).toBe("upcoming");
  });

  it("a published sheet is not owed; an unpublished one is the job (the second write of Publish failed)", () => {
    const c = cellOf("stroke", "upcoming")!;
    const owed = eventNext({ status: c.status, facts: { ...c.next, nextSheet: { ...c.next.nextSheet!, published: false } }, today: TODAY, day })!;
    expect(owed.job.key).toBe("tee-sheet");
    expect(owed.job.action).toBe("Publish Round 1's tee times");
  });

  it("a sheet taken back on the morning of the round is the job until somebody starts; never saved, or a card under way, it is the cards", () => {
    const back = read(sheetTakenBack());
    expect(back.phase).toBe("live");
    expect(back.job.key).toBe("tee-sheet");
    expect(back.job.action).toBe("Publish Round 1's tee times");
    expect(back.job.door).toEqual({ kind: "go", href: "/foursomes" });
    // Published without tee times on purpose: scoring stays the way in on the day.
    expect(read(sheetTakenBack({ saved: false })).job.action).toBe("Open score entry");
    // A player is out: the cards are the job, whatever the sheet says.
    expect(read(sheetTakenBack({ started: true })).job.action).toBe("Open score entry");
  });

  it("a launched event whose sheet is not out has its Now on the ROUND, not on Tee times (the stepper and menu spec words, S2)", () => {
    const c = cellOf("stroke", "upcoming")!;
    const status = {
      ...c.status,
      rounds: c.status.rounds.map((r, i) => (i === 0 ? { ...r, needs: [{ key: "teeSheet" as const, missing: "has no tee times", consequence: "players cannot see when they start", holds: false, fix: "tee-sheet" as const }] } : r)),
    };
    const n = eventNext({ status, facts: { ...c.next, nextSheet: { ...c.next.nextSheet!, published: false } }, today: TODAY, day })!;
    // After Publish the draw stop reads Not used (a sheet owed alone), so the Now cannot sit on it: it sits on the round the job names.
    expect(stop(n, "setup-draw").state).toBe("not-used");
    expect(n.job.key).toBe("tee-sheet");
    expect(n.job.door).toEqual({ kind: "go", href: "/foursomes" });
    expect(n.stops[n.now!].key).toBe(`round-${c.next.rounds[0].id}`);
    expect(n.stops[n.now!].state).toBe("now");
    expect(stop(n, "setup-draw").state).not.toBe("now");
  });

  it("between rounds is not Live either, and Suspend play is not offered", () => {
    for (const fam of ["stroke", "teamCup", "league"] as const) {
      const { n } = at(fam, "between-rounds");
      expect(n.phase, fam).toBe("between-rounds");
      expect(n.playStopOffered, fam).toBe(false);
    }
  });

  it("a suspended play keeps the way back", () => {
    const c = cellOf("stroke", "live")!;
    const n = eventNext({ status: { ...c.status, chip: "Live · Suspended" }, facts: c.next, today: TODAY, day })!;
    expect(n.phaseWord).toBe("Live · Suspended");
    expect(n.playStopOffered).toBe(true);
  });
});

describe("Not used after Publish: optional stops never read To do under a lock (WA-41)", () => {
  it("before Publish, Flights and Prizes are Optional; after it, Flights is Not used and Prizes stays open", () => {
    const ready = at("stroke", "ready").n;
    expect(stop(ready, "setup-flights").state).toBe("optional");
    expect(stop(ready, "setup-prizes").state).toBe("optional");
    const live = at("stroke", "upcoming").n;
    expect(stop(live, "setup-flights").state).toBe("not-used");
    expect(stop(live, "setup-prizes").state).toBe("optional");
    expect(stop(live, "setup-prizes").reason).toBe("Optional · open until results are final.");
  });

  it("a flighted knockout keeps Flights as a REQUIRED stop before the draw", () => {
    const f = FAMILY_FIXTURES.flightedKnockout();
    const st = tournamentStatus(f);
    const base = cellOf("knockout", "ready")!;
    const n = eventNext({ status: st, facts: { ...base.next, rounds: base.next.rounds }, today: TODAY, day })!;
    expect(stop(n, "setup-flights").required).toBe(true);
    const keys = n.stops.map((s) => s.key);
    expect(keys.indexOf("setup-flights")).toBeLessThan(keys.indexOf("setup-draw"));
  });

  it("Published without tee times reads Not used, not a stop left open", () => {
    const c = cellOf("stroke", "upcoming")!;
    const status = {
      ...c.status,
      rounds: c.status.rounds.map((r, i) => (i === 0 ? { ...r, needs: [{ key: "teeSheet" as const, missing: "has no tee times", consequence: "players cannot see when they start", holds: false, fix: "tee-sheet" as const }] } : r)),
    };
    const n = eventNext({ status, facts: c.next, today: TODAY, day })!;
    expect(stop(n, "setup-draw").state).toBe("not-used");
    expect(stop(n, "setup-draw").reason).toBe("Not used · published without tee times.");
    // Required is fixed by the event’s shape: the denominator does not move at Publish.
    expect(stop(n, "setup-draw").required).toBe(true);
    expect(n.count.required).toBe(at("stroke", "upcoming").n.count.required);
  });

  it("no stop reads To do or Now while its own scope is locked, in any cell", () => {
    for (const c of ALL_CELLS) {
      const n = read(c);
      for (const s of n.stops) {
        if (s.group !== "setup") continue;
        const scope = STOP_SCOPE[s.key.replace(/^setup-/, "") as keyof typeof STOP_SCOPE];
        if (scope && c.status.locks[scope].locked) {
          expect(["todo", "now", "optional"], `${c.family} ${c.phase} ${s.key}`).not.toContain(s.state);
        }
      }
    }
  });
});

describe("a flighted knockout’s Flights are done only when every entrant is in a flight", () => {
  it("is not done with a player in no flight, and is done with all placed", () => {
    const base = cellOf("knockout", "ready")!;
    const status = tournamentStatus(FAMILY_FIXTURES.flightedKnockout());
    const open = eventNext({ status, facts: { ...base.next, groups: 3, unplacedInFlights: 2 }, today: TODAY, day })!;
    expect(stop(open, "setup-flights").state).not.toBe("done");
    expect(stop(open, "setup-flights").required).toBe(true);
    const placed = eventNext({ status, facts: { ...base.next, groups: 3, unplacedInFlights: 0 }, today: TODAY, day })!;
    expect(stop(placed, "setup-flights").state).toBe("done");
    const one = eventNext({ status, facts: { ...base.next, groups: 1, unplacedInFlights: 0 }, today: TODAY, day })!;
    expect(stop(one, "setup-flights").state).not.toBe("done");
  });

  it("on a finished event a never-made OPTIONAL stop is Not used and a REQUIRED set-up stop reads Done", () => {
    const c = cellOf("stroke", "complete")!;
    const n = eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;
    expect(stop(n, "setup-flights").state).toBe("not-used");
    expect(n.stops.filter((s) => s.group === "setup" && s.required).every((s) => s.state === "done")).toBe(true);
    // Tees asked only while setting up: a published event is not held to them.
    const tees = eventNext({ status: c.status, facts: { ...c.next, teesChosen: false }, today: TODAY, day })!;
    expect(stop(tees, "setup-details").state).toBe("done");
  });
});

describe("the count shows required and optional stops separately", () => {
  it("Set up · 5 of 5 done · 2 optional, over exactly the stops drawn", () => {
    const { n } = at("stroke", "ready");
    expect(n.count).toEqual({ group: "setup", done: 4, required: 5, optional: 2 });
    expect(countWords(n.count)).toBe("Set up · 4 of 5 done · 2 optional");
  });

  it("making a flight does not move the denominator", () => {
    const base = at("stroke", "ready");
    const flights = { ...base.c.status, setup: { ...base.c.status.setup, steps: base.c.status.setup.steps.map((s) => (s.key === "grouping" ? { ...s, done: true, optional: false } : s)) } };
    const n = eventNext({ status: flights, facts: base.c.next, today: TODAY, day })!;
    expect(n.count.required).toBe(base.n.count.required);
    expect(n.count.optional).toBe(base.n.count.optional);
  });
});

describe("the finish: Make results final -> Winners & money -> Complete (WA-10)", () => {
  it("results final with a prize not awarded: the one open stop is Winners & money, and the job is Award prizes", () => {
    const { n } = at("stroke", "results-final");
    expect(n.phase).toBe("results-final");
    expect(n.job.key).toBe("award");
    expect(n.job.action).toBe(ACT_WORDS.award);
    expect(n.job.door).toEqual({ kind: "go", href: "/prizes#winners" });
    expect(n.stops[n.now!].key).toBe("winners");
  });

  it("everything awarded: Complete is a state, with no Now, no press and every stop done or not used", () => {
    for (const fam of CELL_FAMILIES) {
      const { n } = at(fam, "complete");
      expect(n.phase, fam).toBe("complete");
      expect(n.now, fam).toBeNull();
      expect(n.job.action, fam).toBeNull();
      expect(n.job.door, fam).toEqual({ kind: "none" });
      expect(n.stops.every((s) => s.state === "done" || s.state === "not-used"), fam).toBe(true);
    }
  });

  it("with nothing offered, Winners & money is not drawn and the event is Complete at once", () => {
    const c = cellOf("stroke", "complete")!;
    const n = eventNext({ status: c.status, facts: { ...c.next, finish: { offered: false, placing: 0, placingAwarded: 0 } }, today: TODAY, day })!;
    expect(n.stops.some((s) => s.key === "winners")).toBe(false);
    expect(n.phase).toBe("complete");
  });

  it("the quiet share line is the complete phase's only job, inside its window", () => {
    const c = cellOf("stroke", "complete")!;
    const n = eventNext({ status: c.status, facts: { ...c.next, share: { text: "Results are ready to share", href: "/results" } }, today: TODAY, day })!;
    expect(n.job.key).toBe("share");
    expect(n.job.quiet).toBe(true);
    expect(n.job.action).toBeNull();
  });

  it("the lock is said per part, never as one blanket", () => {
    const live = at("stroke", "upcoming").n;
    expect(live.lockLine).toMatch(/^Fixed: .*· Open: .*prizes until results are final/);
    expect(live.lockLine).not.toMatch(/Setup locked/);
    expect(at("stroke", "setting-up").n.lockLine).toBe("");
  });
});

describe("what a round under way waits for is closing-words' one answer (B139)", () => {
  const underWay = (family: "knockout" | "flightedKnockout" | "stroke") => {
    const base = launched(FAMILY_FIXTURES[family]());
    const tf = { ...base, rounds: base.rounds.map((r) => ({ ...r, hasResult: true, closed: false, playedOn: TODAY })) };
    const cell = cellOf("knockout", "ready")!;
    return eventNext({ status: tournamentStatus(tf), facts: { ...cell.next, rounds: tf.rounds.map((r) => ({ id: r.id, day: "", teeSheetSaved: r.teeSheetSaved, teeSheetPublished: true })) }, today: TODAY, day })!;
  };
  it("an open knockout round has no tick, so it says it is being played and nothing of a close, nor of a card", () => {
    for (const family of ["knockout", "flightedKnockout"] as const) {
      const round = underWay(family).stops.find((s) => s.group === "play")!;
      expect(round.reason, family).toBe("Round 1 is being played.");
      expect(round.reason).not.toContain("card");
    }
  });
  it("a card round says it closes when the last card is in", () => {
    expect(underWay("stroke").stops.find((s) => s.group === "play")!.reason).toMatch(/It can be closed once the last card is in\.$/);
  });

  /**
   * THE JOB'S LINE, BY WHETHER THE ROUND HAS THE TICK (the UX Writer's 7p, 29 Dec 2026). Which rounds have none is worked from how each is
   * played, not asked of `closingTickShown`: an open knockout and a cup session won in match points are closed by Make results final alone.
   */
  const LAST_MATCH = ". It can be closed once the last match is finished";
  const LINES: Array<[string, { type: string; format: string }, string]> = [
    ["a cup's singles", { type: "Team Session", format: "Match Play" }, ""],
    ["a cup's Nassau", { type: "Team Session", format: "Nassau" }, ""],
    ["an open knockout", { type: "Bracket Stage", format: "Match Play" }, ""],
    ["a cup's four-ball, which has the tick", { type: "Team Session", format: "Four-Ball" }, LAST_MATCH],
    ["a round robin in match points", { type: "Round Robin", format: "Match Play" }, LAST_MATCH],
    ["a round robin of Nassaus", { type: "Round Robin", format: "Nassau" }, LAST_MATCH],
  ];
  it.each(LINES)("%s: being played and part played, with the second sentence only where there is a tick", (_name, stage, then) => {
    const said = (playedOn: string) => {
      const base = launched(FAMILY_FIXTURES.stroke());
      // The event's days are the round's: with none on either, a round with matches out is part played.
      const dates = { startOn: playedOn, endOn: playedOn };
      const tf = { ...base, ...dates, rounds: [{ ...base.rounds[0], ...stage, matches: 4, matchesOver: 1, hasResult: true, closed: false, playedOn, label: "Session 1" }] };
      const cell = cellOf("knockout", "ready")!;
      const n = eventNext({ status: tournamentStatus(tf), facts: { ...cell.next, ...dates, board: null, nextSheet: null, rounds: tf.rounds.map((r) => ({ id: r.id, day: playedOn, teeSheetSaved: true, teeSheetPublished: true })) }, today: TODAY, day })!;
      return n.job.text;
    };
    expect(said(TODAY)).toBe(`Session 1 is being played${then}`);
    expect(said("")).toBe(`Session 1 is part played${then}`);
  });
});

/**
 * A LEAGUE OF ROUND ROBINS IS ON ONE ROUND, AND HOME NAMES IT (the Golf Product Lead's ruling, 18 Dec 2026, (c) and (e)). `on` is
 * the round the board is on, which the loader says; here, the job, the step bar's Now and the sentence that go with it. Each
 * expectation is the ruling's own words or the round a secretary would name.
 */
describe("a league of round robins: the job names the round it is on, and what holds it there", () => {
  type Week = { over: number; of?: number; begun?: number; on?: string; scored?: string; closed?: boolean };
  const league = (onRound: number, weeks: Week[], more: { suspended?: boolean; completed?: boolean } = {}): EventNext => {
    const base = launched(FAMILY_FIXTURES.roundRobinFlights());
    const tf = {
      ...base,
      startOn: "",
      endOn: "",
      playSuspended: !!more.suspended,
      status: more.completed ? "completed" : base.status,
      rounds: weeks.map((w, i) => ({
        ...base.rounds[0],
        id: `r${i + 1}`,
        position: i,
        label: `Round ${i + 1}`,
        matches: w.of ?? 6,
        matchesOver: w.over,
        hasResult: (w.begun ?? w.over) > 0,
        closed: !!w.closed,
        scheduled: !!w.on,
        playedOn: w.on ?? "",
        scoredOn: w.scored ?? ((w.begun ?? w.over) > 0 ? "2026-10-30" : ""),
      })),
    };
    const cell = cellOf("league", "live")!;
    const now = weeks[onRound - 1];
    const facts: EventNextFacts = {
      ...cell.next,
      startOn: "",
      endOn: "",
      nextSheet: null,
      board: { roundId: `r${onRound}`, round: `Round ${onRound}`, day: now.on ?? "", closed: !!now.closed, unit: "matches", started: now.begun ?? now.over, certified: 0, total: now.of ?? 6 },
      rounds: tf.rounds.map((r) => ({ id: r.id, day: r.playedOn, teeSheetSaved: r.teeSheetSaved, teeSheetPublished: false })),
      league: { on: `r${onRound}`, rounds: tf.rounds.filter((r) => r.matches > 0).map((r) => ({ id: r.id, matches: r.matches, over: r.matchesOver })) },
    };
    return eventNext({ status: tournamentStatus(tf), facts, today: TODAY, day })!;
  };
  const nowOf = (n: EventNext) => n.stops.filter((s) => s.state === "now").map((s) => s.roundId);
  const SENTENCE = "Round 1: 5 of 6 matches finished. Round 2 opens when the last one is in, or when you close Round 1.";

  it("one postponed match: the sentence, the press that opens Round 1's scores, and Round 1 the Now", () => {
    for (const scored of ["2026-10-30", TODAY]) {
      const n = league(1, [{ over: 5, scored }, { over: 0 }]);
      expect(n.job, scored).toMatchObject({ key: "cards", text: SENTENCE, action: "Open Round 1 scores", door: { kind: "go", href: "/entry?round=r1" }, roundId: "r1", quiet: false, enabled: true });
      expect(n.held).toEqual({ roundId: "r1", text: SENTENCE, next: "Round 2" });
      expect(nowOf(n)).toEqual(["r1"]);
      expect(n.stops.find((s) => s.roundId === "r1")!.reason).toBe(SENTENCE);
    }
  });

  it("the status card's button is the same press, though the next week owes its day or its draw", () => {
    const owed = (kind: "schedule" | "draw") => ({ kind, label: "Set Round 2’s day", href: "/stages", roundId: "r2", enabled: true, disabledBecause: null, wayOut: null, asks: null }) as const;
    const held = league(1, [{ over: 5 }, { over: 0 }]).job;
    for (const kind of ["schedule", "draw"] as const) {
      expect(pressOf(held, owed(kind))).toEqual({ kind: "link", label: "Open Round 1 scores", href: "/entry?round=r1", text: SENTENCE });
    }
    // Round 1 begun and nothing over: a wait, with no button that names another round.
    expect(pressOf(league(1, [{ over: 0, begun: 3 }, { over: 0 }]).job, owed("schedule")).kind).toBe("none");
    // CONTROL: before Round 1 has begun, the day owed is the press, as it always was.
    expect(pressOf(league(1, [{ over: 0 }, { over: 0 }]).job, owed("schedule"))).toMatchObject({ kind: "link", href: "/stages?round=r2" });
  });

  it("two of them, and a Round 2 with its own day: that day opens it", () => {
    const n = league(1, [{ over: 4 }, { over: 0, on: "2027-01-07" }]);
    expect(n.job.text).toBe(`Round 1: 4 of 6 matches finished. Round 2 opens on ${day("2027-01-07")}, or sooner if you close Round 1.`);
    expect(league(1, [{ over: 4 }, { over: 0 }]).job.text).toBe("Round 1: 4 of 6 matches finished. Round 2 opens when the last 2 are in, or when you close Round 1.");
  });

  it("with its own day gone by and a match still out it is the same sentence and the same press, Round 2 dated or not", () => {
    for (const [on, said] of [
      ["2026-11-09", `Round 1: 5 of 6 matches finished. Round 2 opens on ${day("2026-11-09")}, or sooner if you close Round 1.`],
      ["", SENTENCE],
    ]) {
      const n = league(1, [{ over: 5, on: "2026-11-02" }, { over: 0, on }]);
      expect(n.job).toMatchObject({ key: "cards", text: said, action: "Open Round 1 scores", door: { kind: "go", href: "/entry?round=r1" }, roundId: "r1" });
      expect(n.held).toEqual({ roundId: "r1", text: said, next: "Round 2" });
      expect(nowOf(n)).toEqual(["r1"]);
    }
  });

  /** The second ruling of 18 Dec 2026: every match over, and the next round's own day still to come. */
  describe("every match over, and Round 2's day still to come", () => {
    const ALL_IN = `Round 1: all 6 matches finished. Round 2 opens on ${day("2026-11-09")}, or sooner if you close Round 1.`;
    it.each([
      ["the day after", { over: 6, on: "2026-11-02", scored: "2026-11-02" }],
      ["on the night itself", { over: 6, on: TODAY, scored: TODAY }],
      ["with no day of its own", { over: 6 }],
      ["the last match of it finished late, today", { over: 6, on: "2026-10-27", scored: TODAY }],
    ])("is Round 1's close: %s", (_when, first) => {
      const n = league(1, [first, { over: 0, on: "2026-11-09" }]);
      expect(n.job).toMatchObject({ key: "close", text: ALL_IN, action: "Close Round 1", door: { kind: "go", href: "/stages?round=r1&open=close" }, roundId: "r1", quiet: false, enabled: true });
      expect(n.held).toEqual({ roundId: "r1", text: ALL_IN, next: "Round 2" });
      expect(nowOf(n)).toEqual(["r1"]);
      expect(n.stops[n.now!].reason).toBe(ALL_IN);
      expect(n.count).toEqual({ group: "play", done: 0, required: 2, optional: 0 });
    });

    it("is the status card's button too, though a later week owes its day or its draw", () => {
      const job = league(1, [{ over: 6 }, { over: 0, on: "2026-11-09" }, { over: 0 }]).job;
      for (const kind of ["schedule", "draw"] as const) {
        expect(pressOf(job, { kind, label: "Set Round 3’s day", href: "/stages", roundId: "r3", enabled: true, disabledBecause: null, wayOut: null, asks: null })).toEqual({ kind: "link", label: "Close Round 1", href: "/stages?round=r1&open=close", text: ALL_IN });
      }
    });

    it("a round of one match says the match", () => {
      const n = league(1, [{ over: 1, of: 1, on: "2026-11-02" }, { over: 0, of: 1, on: "2026-11-09" }]);
      expect(n.job).toMatchObject({ key: "close", text: `Round 1: the match is finished. Round 2 opens on ${day("2026-11-09")}, or sooner if you close Round 1.`, action: "Close Round 1" });
    });

    it("names the next round not closed, where the one between was called off", () => {
      const n = league(1, [{ over: 6, on: "2026-11-02" }, { over: 0, on: "2026-11-09", closed: true }, { over: 0, on: "2026-11-16" }]);
      expect(n.job.text).toBe(`Round 1: all 6 matches finished. Round 3 opens on ${day("2026-11-16")}, or sooner if you close Round 1.`);
      expect(n.count).toEqual({ group: "play", done: 1, required: 3, optional: 0 });
    });
  });

  it("an overdue round is closed, not waited for, where no later round is drawn or no match of it is over", () => {
    const overdue = { on: "2026-11-02", scored: "2026-11-02" };
    for (const [what, weeks] of [
      ["5 of 6 over, and no later round", [{ over: 5, ...overdue }]],
      ["5 of 6 over, and Round 2 not drawn", [{ over: 5, ...overdue }, { over: 0, of: 0, on: "2026-11-09" }]],
      ["none over, and Round 2 drawn", [{ over: 0, begun: 3, ...overdue }, { over: 0, on: "2026-11-09" }]],
    ] as const) {
      const n = league(1, [...weeks]);
      expect(n.job, what).toMatchObject({ key: "close", action: "Close Round 1", door: { kind: "go", href: "/stages?round=r1&open=close" }, roundId: "r1" });
      expect(n.held, what).toBeNull();
    }
  });

  it("the last round, with every match over, is closed, and nothing is said of a next one", () => {
    const n = league(3, [{ over: 6, closed: true }, { over: 6, closed: true }, { over: 6, on: "2026-11-02", scored: "2026-11-02" }]);
    expect(n.job).toMatchObject({ key: "close", text: "Round 3 · every match is finished", action: "Close Round 3", door: { kind: "go", href: "/stages?round=r3&open=close" }, roundId: "r3" });
    expect(n.held).toBeNull();
    expect(JSON.stringify(n)).not.toMatch(/ opens /);
    // CONTROL: one match of it still out is "not closed yet", never "every match is finished".
    expect(league(3, [{ over: 6, closed: true }, { over: 6, closed: true }, { over: 5, on: "2026-11-02", scored: "2026-11-02" }]).job.text).toBe("Round 3 is not closed yet");
  });

  it("asks for Round 2's day only once Round 1 is over", () => {
    for (const first of [{ over: 0, begun: 3 }, { over: 5 }, { over: 5, on: "2026-11-02" }]) {
      const n = league(1, [first, { over: 0 }]);
      expect(n.job.key, JSON.stringify(first)).not.toBe("schedule");
      expect(n.job.roundId).toBe("r1");
    }
    expect(league(2, [{ over: 6 }, { over: 0 }]).job).toMatchObject({ key: "schedule", roundId: "r2", action: "Set Round 2’s day" });
  });

  it("says nothing of it with no later round drawn, with no match over, or once play is suspended", () => {
    for (const n of [league(1, [{ over: 5 }]), league(1, [{ over: 5 }, { over: 0, of: 0 }]), league(1, [{ over: 0, begun: 2 }, { over: 0 }])]) {
      expect(n.held).toBeNull();
      expect(JSON.stringify(n)).not.toMatch(/opens when|or sooner if/);
    }
    expect(league(1, [{ over: 5 }, { over: 0 }], { suspended: true }).job.text).toBe("Play is suspended in Round 1. Resume play when the course is ready");
    expect(league(2, [{ over: 5, closed: true }, { over: 5, closed: true }], { completed: true }).held).toBeNull();
  });

  it.each([
    ["Round 2's own day has come, and nothing is scored on it", [{ over: 5, on: "2026-10-27" }, { over: 0, on: TODAY }]],
    ["the day after it, with scores in", [{ over: 5, on: "2026-10-26" }, { over: 2, on: "2026-11-02" }]],
    ["more than half of Round 2 is out", [{ over: 5 }, { over: 0, begun: 4 }]],
    ["more than half of Round 2 is out before its day, and every match of Round 1 is over", [{ over: 6, on: "2026-11-02" }, { over: 0, begun: 4, on: "2026-11-09" }]],
    ["Round 1 is closed with a match out", [{ over: 5, closed: true }, { over: 0 }]],
    ["Round 1 is closed with every match over, and Round 2 is next week's", [{ over: 6, on: "2026-11-02", closed: true }, { over: 0, on: "2026-11-09" }]],
    ["every match of Round 1 is over, and Round 2 has no day", [{ over: 6 }, { over: 0 }]],
    ["every match of Round 1 is over, and today is Round 2's day", [{ over: 6, on: "2026-10-27" }, { over: 0, on: TODAY }]],
  ])("the league is on Round 2: %s", (_what, weeks) => {
    const n = league(2, weeks);
    expect(n.job.roundId).toBe("r2");
    expect(nowOf(n)).toEqual(["r2"]);
    expect(n.held?.roundId ?? null, "Round 1 holds nobody now").not.toBe("r1");
  });

  it("a hole in some of Round 1's matches, none of them over: still Round 1, not the day of a Round 2 nobody dated", () => {
    const n = league(1, [{ over: 0, begun: 3 }, { over: 0 }]);
    expect(n.job.roundId).toBe("r1");
    expect(nowOf(n)).toEqual(["r1"]);
  });

  it("a pair who play their Round 2 match early move nobody, on the day they play it or after", () => {
    for (const scored of [TODAY, "2026-11-01"]) {
      const n = league(1, [{ over: 4 }, { over: 1, scored }]);
      expect(n.job.roundId, scored).toBe("r1");
      expect(n.held?.roundId).toBe("r1");
    }
  });

  it("on the third week, with matches out in both weeks before it, the job is Round 3's", () => {
    const n = league(3, [{ over: 5, on: "2026-10-20" }, { over: 4, on: "2026-10-27" }, { over: 0, on: TODAY }]);
    expect(n.job.roundId).toBe("r3");
    expect(nowOf(n)).toEqual(["r3"]);
  });
});

describe("a flighted knockout that has launched shows Set up done, with THREE flights (bracketDraws)", () => {
  const facts = FAMILY_FIXTURES.flightedKnockout();
  const cell = cellOf("knockout", "ready")!;
  const read = (tf: typeof facts) => eventNext({ status: tournamentStatus(tf), facts: cell.next, today: TODAY, day })!;
  it("three draws, launched: the Flights stop is done and no Set up stop is to do", () => {
    expect(facts.knockout!.draws).toHaveLength(3);
    const n = read(launched(facts));
    expect(stop(n, "setup-flights").state).toBe("done");
    expect(n.stops.filter((s) => s.group === "setup" && s.required && s.state !== "done")).toEqual([]);
  });
  it("CONTROL: before launch, with no flights made, the Flights stop is still to do", () => {
    expect(stop(read(facts), "setup-flights").state).not.toBe("done");
  });
});

describe("Launch is offered whenever the machine offers it, the job or not", () => {
  it("a draft with an earlier job still offers it; a published event does not", () => {
    const draft = cellOf("stroke", "setting-up")!;
    expect(eventNext({ status: draft.status, facts: draft.next, today: TODAY, day })!.launchOffered).toBe(true);
    const live = cellOf("stroke", "live")!;
    expect(eventNext({ status: live.status, facts: live.next, today: TODAY, day })!.launchOffered).toBe(false);
  });
});

/**
 * A WINNER TO CONFIRM AGAIN (G3, 13 Dec 2026): his own disqualification took him off the contest, and its money waits until the
 * Committee names somebody. The home, the status card and the button say that one thing, and a dispute still goes first.
 */
describe("a prize whose winner was disqualified is the one job until somebody is named", () => {
  const read = (step: "live" | "play-over", over = {}) => {
    const c = cellOf("stroke", step)!;
    const n = eventNext({ status: c.status, facts: { ...c.next, winnerAgain: { what: "Nearest the pin", count: 1, stageId: "r1" }, ...over }, today: TODAY, day })!;
    return { n, press: pressOf(n.job, c.status.nextAction, false) };
  };
  it.each(["live", "play-over"] as const)("%s: the line, the press and its door", (step) => {
    const { n, press } = read(step);
    expect(n.job).toMatchObject({ key: "confirm-winner", text: "Nearest the pin needs its winner confirmed again" });
    expect(press).toMatchObject({ kind: "link", label: "Confirm the winner again", href: "/prizes?round=r1" });
  });
  it("two of them are counted, and nothing waiting changes nothing", () => {
    expect(read("play-over", { winnerAgain: { what: "Nearest the pin", count: 2, stageId: "" } }).n.job.text).toBe("2 prizes need their winners confirmed again");
    expect(read("play-over", { winnerAgain: null }).n.job.key).not.toBe("confirm-winner");
  });
});

/**
 * A DRAFT'S ONE PRESS WHILE AN INTERRUPT IS PENDING (Golf Product Lead ruling, 6 Dec 2026): when `eventNext.job` is an interrupt
 * (entries awaiting approval, strokes owed), the status card's primary press is that job's door and Launch stays one press away as
 * the SECONDARY offer (`launchOffered`). The guests' morning is a launched event's.
 */
describe("a draft with an interrupt pending: the interrupt is the one press, Launch the secondary offer", () => {
  const draft = () => cellOf("stroke", "ready")!;
  it("entries awaiting approval: the press is the link 'Approve entries' to /registration, and Launch is still offered", () => {
    const c = draft();
    const n = eventNext({ status: c.status, facts: { ...c.next, awaitingApproval: 2 }, today: TODAY, day })!;
    expect(n.job.key).toBe("entries");
    const press = pressOf(n.job, c.status.nextAction, false);
    expect(press).toMatchObject({ kind: "link", label: "Approve entries", href: "/registration" });
    expect(n.launchOffered).toBe(true);
  });
  it("strokes owed: the press is 'Give strokes', and Launch is still offered", () => {
    const c = draft();
    const strokes = { roundId: "r1", round: "Round 1", day: TODAY, count: 1 };
    const n = eventNext({ status: c.status, facts: { ...c.next, strokes }, today: TODAY, day })!;
    expect(n.job.key).toBe("strokes");
    const press = pressOf(n.job, c.status.nextAction, false);
    expect(press.kind).toBe("link");
    expect(n.launchOffered).toBe(true);
  });
  it("the guests' morning belongs to a launched event: a draft on a day of play has no guests-today job, a live one has", () => {
    const morning = { closedDay: "2026-11-02" };
    const d = draft();
    const asDraft = eventNext({ status: d.status, facts: { ...d.next, guestMorning: morning }, today: TODAY, day })!;
    expect(asDraft.job.key).not.toBe("guests-today");
    const l = cellOf("stroke", "live")!;
    const asLive = eventNext({ status: l.status, facts: { ...l.next, guestMorning: morning }, today: TODAY, day })!;
    expect(asLive.job.key).toBe("guests-today");
  });
  it("SWEEP: Launch is never the press over an interrupt, in any cell or with any interrupt added", () => {
    const interrupts: Partial<EventNextFacts>[] = [{}, { awaitingApproval: 1 }, { strokes: { roundId: "r1", round: "Round 1", day: TODAY, count: 1 } }, { disputed: 1 }];
    for (const c of ALL_CELLS) {
      for (const over of interrupts) {
        const facts = { ...c.next, ...over, ...(over.disputed ? { board: c.next.board ?? { roundId: "r1", round: "Round 1", day: TODAY, closed: false, unit: "cards" as const, started: 1, certified: 0, total: 4 } } : {}) };
        const n = eventNext({ status: c.status, facts, today: TODAY, day })!;
        const press = pressOf(n.job, c.status.nextAction, false);
        const isLaunch = press.kind === "move" && press.act === "publish";
        if (n.job.interrupt) expect(isLaunch, `${c.family} ${c.phase} ${n.job.key}`).toBe(false);
        if (isLaunch) expect(n.job.interrupt, `${c.family} ${c.phase}`).toBe(false);
      }
    }
  });
});

describe("after launch, a later round with no date is a job named for the round (A4 follow-up, 10 Dec 2026)", () => {
  /** A medal with a second round; `dated` gives Round 2 its day. The club's day is told (`TODAY`), never read. */
  const twoRounds = (phase: "ready" | "upcoming", dated: boolean) => {
    const c = cellOf("stroke", phase, (f) => ({ ...f, rounds: [f.rounds[0], { ...f.rounds[0], id: "r2", position: 1, label: "Round 2", scheduled: dated }] }))!;
    const next = { ...c.next, rounds: c.next.rounds.map((r) => (r.id === "r2" ? { ...r, day: dated ? "2026-11-20" : "" } : r)) };
    return eventNext({ status: c.status, facts: next, today: TODAY, day })!;
  };

  it("Round 1 undated in a two-round event: its day is asked for before its tee sheet, though the event's day is lent to it", () => {
    const c = cellOf("stroke", "upcoming", (f) => ({
      ...f,
      rounds: [{ ...f.rounds[0], scheduled: false }, { ...f.rounds[0], id: "r2", position: 1, label: "Round 2", scheduled: false }],
    }))!;
    const [r1] = c.next.rounds;
    const facts = {
      ...c.next,
      nextSheet: { roundId: r1.id, round: "Round 1", day: r1.day, published: false },
      rounds: c.next.rounds.map((r) => (r.id === "r2" ? { ...r, day: "" } : r)),
    };
    const n = eventNext({ status: c.status, facts, today: TODAY, day })!;
    expect(n.phase).toBe("upcoming");
    expect(n.job).toMatchObject({ key: "schedule", roundId: r1.id, action: "Set Round 1’s day" });
  });

  it("an undated Round 2 after launch: the job is Set Round 2’s day, opening that round, and its stop is the Now", () => {
    const n = twoRounds("upcoming", false);
    expect(n.job.key).toBe("schedule");
    expect(n.job.action).toBe("Set Round 2’s day");
    expect(n.job.door).toEqual({ kind: "go", href: "/stages?round=r2" });
    expect(n.job.enabled).toBe(true);
    expect(n.job.roundId).toBe("r2");
    expect(n.stops[n.now!].key).toBe("round-r2");
    expect(n.stops[n.now!].reason).toBe("Round 2 has no date, so players cannot see when they play.");
  });

  it("CONTROL: every launched-undated cell of the sweep offers it (the sweep is not passing on nothing)", () => {
    expect(LAUNCHED_LATER_ROUND_UNDATED.length).toBeGreaterThanOrEqual(5);
    for (const c of LAUNCHED_LATER_ROUND_UNDATED) {
      const n = read(c);
      expect(n.job.key, `${c.family} ${c.phase}`).toBe("schedule");
      expect(n.job.action, `${c.family} ${c.phase}`).toMatch(/^Set Round \d+’s day$/);
    }
  });

  it("it never takes a live round's score entry: live, Round 2 undated, Round 1 under way, the job stays Open score entry", () => {
    const c = cellOf("stroke", "live", (f) => ({ ...f, rounds: [f.rounds[0], { ...f.rounds[0], id: "r2", position: 1, label: "Round 2", scheduled: false }] }))!;
    const next = { ...c.next, rounds: c.next.rounds.map((r) => (r.id === "r2" ? { ...r, day: "" } : r)) };
    const n = eventNext({ status: c.status, facts: next, today: TODAY, day })!;
    expect(n.job.key).toBe("cards");
    expect(n.job.action).toBe("Open score entry");
  });

  it("before launch there is no such job: Launch stays the job", () => {
    const n = twoRounds("ready", false);
    expect(n.job.key).toBe("publish");
    expect(n.job.action).not.toMatch(/date/i);
  });

  it("once Round 2 is dated there is no such job", () => {
    const n = twoRounds("upcoming", true);
    expect(n.job.key).not.toBe("schedule");
    expect(n.job.action ?? "").not.toMatch(/date/i);
  });
});

/**
 * PLAY SUSPENDED ON THE ROUND'S OWN DAY (Rule 5.7): the next thing to do is Resume play, so the new Home and the track beside it say
 * so (`nextOnHome`), and every other reader keeps the job it read before.
 */
describe("what the new Home says is next while play is suspended", () => {
  const SAID = "Play is suspended in Round 1. Resume play when the course is ready";
  const stopped = (over: Partial<Cell["next"]> = {}): EventNext => {
    const c = cellOf("stroke", "live", (f) => ({ ...f, playSuspended: true }))!;
    return read({ ...c, next: { ...c.next, ...over } });
  };

  it("on the day, cards still out: a wait for Resume play, on the same stop, and the stop says it too", () => {
    const n = stopped();
    expect(n.job, "CONTROL: the job as every other reader has it").toMatchObject({ key: "cards", text: "Round 1 · 2 of 8 cards in", action: "Open score entry" });
    const home = nextOnHome(n);
    expect(home.job).toEqual({ ...n.job, key: "waiting", text: SAID, action: null, door: { kind: "none" }, quiet: true });
    expect(home.stops[home.now!]).toMatchObject({ key: "round-r1", state: "now", reason: `${SAID}.` });
    // Nothing else moves: the phase, the count, every other stop.
    expect({ ...home, job: null, stops: null }).toEqual({ ...n, job: null, stops: null });
    expect(home.stops.filter((_, i) => i !== home.now)).toEqual(n.stops.filter((_, i) => i !== n.now));
    expect(n.stops[n.now!].reason, "CONTROL: the answer it was made from is not changed").toBe("Round 1 · 2 of 8 cards in.");
  });

  it("a round part played on a day gone by already said it, in the same words", () => {
    const n = read(notClosed("stroke", { moment: "suspended yesterday, none today", phase: "between-rounds", rounds: 1, played: "2026-11-02", suspended: true, certified: 6 }));
    expect(n.job).toMatchObject({ key: "waiting", text: SAID });
    expect(nextOnHome(n)).toEqual(n);
  });

  it("another job stands as it is: a dispute, an approval, every card in, and the results", () => {
    for (const [over, key] of [[{ disputed: 1 }, "settle"], [{ awaitingApproval: 2 }, "entries"]] as const) {
      const n = stopped(over);
      expect(n.job.key, "CONTROL").toBe(key);
      expect(nextOnHome(n), key).toBe(n);
    }
    const board = cellOf("stroke", "live")!.next.board!;
    const allIn = stopped({ board: { ...board, started: 8, certified: 8 } });
    expect(allIn.job).toMatchObject({ key: "close", action: "Close Round 1" });
    expect(nextOnHome(allIn)).toBe(allIn);
    const over = read(cellOf("stroke", "play-over", (f) => ({ ...f, playSuspended: true }))!);
    expect(over.job.key).toBe("final");
    expect(nextOnHome(over)).toBe(over);
  });

  it("with play on, no cell changes at all", () => {
    for (const c of [...ALL_CELLS, ...NOT_CLOSED.filter((x) => !x.tf.playSuspended)]) {
      const n = read(c);
      expect(n.resume, `${c.family} ${c.phase}`).toBeNull();
      expect(nextOnHome(n)).toBe(n);
    }
  });
});
