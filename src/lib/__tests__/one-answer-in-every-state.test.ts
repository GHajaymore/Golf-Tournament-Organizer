import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { cardPressOf, endEarlyOf, playStepFor, trackFrom, type LifecycleTrack } from "../domain/lifecycle-track";
import { tournamentJob, whatsNext } from "../domain/needs-you-now";
import { barStatusOf, cardTagOf, legacyJobShape, pressOf, viewOf } from "../domain/next-press";
import { BOARD_WORDS, boardPhaseOf, boardWordOf, seasonWordOf } from "../domain/board-word";
import { listWordOf, stepOf } from "../domain/tournament-step";
import { consoleOffersPlayStop } from "../domain/play-status";
import { GROUP_WORDS, STOP_SCOPE, WINNERS_DOOR, countWords, eventNext, needSentence, type EventNext, type StopKey } from "../domain/event-next";
import { MOST_TICKS, homeTotals } from "../domain/home-card";
import { jobRefused, nowOn } from "../domain/now-press";
import { playingRoundDays } from "../domain/round-dates";
import { STEP_TAG, launchDialogOf, statusCardOf, tournamentStatus } from "../domain/tournament-status";
import { NEW_ROOM_NAMES } from "../room-names";
import { ALL_CELLS, LAUNCHED_LATER_ROUND_UNDATED, NOT_CLOSED, READY_LATER_ROUND_UNDATED, READY_NO_TEE_TIMES, TODAY, day, readyNoTees, sheetTakenBack, type Cell } from "../domain/__tests__/event-next-fixtures";
import { readSource } from "./source";
import { drawnWords } from "./drawn-words";
import { AFTER_DELETE, deletedLine } from "../domain/deleted-words";

vi.mock("@/app/actions/tournament", () => ({ setEventStatus: async () => ({ ok: true }), publishToPlayers: async () => ({ ok: true }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
const { LifecycleBar } = await import("@/components/LifecycleBar");
const { EventContextBar } = await import("@/components/EventContextBar");
const { TimelineStep } = await import("@/components/RoundsTimeline");

/**
 * ONE ANSWER IN EVERY STATE: Ajay's acceptance for the navigation build (6 Dec 2026): "why do I have to find
 * these issues when I have an expert team?"
 *
 * The track's Now, What's next's line for the event, the status card's press and the primary button name the
 * SAME next job; the count equals the stops drawn; no stop reads "To do" under a lock; a skipped optional
 * stop reads "Not used"; a finished event has no open stop; Upcoming is not Live.
 *
 * 4 families (a stroke medal, a knockout, a team cup, a weekly league) x 8 phases, less the one impossible
 * cell (a knockout between rounds: the fixture has one round). Each cell is asserted twice:
 *
 *   (a) `eventNext` itself satisfies every invariant. GREEN from slice S1.
 *   (b) every surface, as it is drawn TODAY (`SURFACES` below, today's functions), agrees with it. RED on
 *       today's main; each is `it.fails` while it is red, listed in `RED_TODAY`.
 *
 * THE RATCHET. As a slice wires a surface it points that surface's adapter in `SURFACES` at `eventNext`,
 * the `it.fails` cell goes red on its own ("expected to fail"), and the slice deletes the cell from
 * `RED_TODAY`, promoting it to `it`. The count below can only fall, and must be 0 by S6.
 * The cells are the proof the sweep can fail: they are red on today's code, and the count is held.
 */

type Phase = Cell["phase"];

const nextOf = (c: Cell): EventNext => eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;

/** Today's surfaces, built from the same facts the app builds them from. S2/S3/S4 repoint these at `eventNext`. */
const SURFACES = {
  /** The shell's button and the card's press: `tournamentJob`. */
  job: (c: Cell) => tournamentJob(c.jobFacts, TODAY, day),
  /** The track (`LifecycleStepper`): S2 made it a projection of `eventNext`. */
  track: (c: Cell): LifecycleTrack => trackFrom(nextOf(c), c.status),
  /** What's next, for this event alone (S3: one line per event, from `eventNext`). */
  home: (c: Cell) => whatsNext({ events: [{ eventId: c.jobFacts.eventId, name: c.jobFacts.name, next: nextOf(c), due: TODAY }] }),
  /** The status card's press (S3: read from `eventNext`'s job). */
  card: (c: Cell) => pressOf(nextOf(c).job, c.status.nextAction, !!endEarlyOf(c.status, legacyJobShape(nextOf(c).job))),
  /** The status card's TAG, read off the card as it is DRAWN (`LifecycleBar`): its word, and whether it has the live dot and colour. */
  cardTag: (c: Cell) => {
    const summary = { name: c.jobFacts.name, dates: "", course: "", format: "", overall: "", players: 0, flights: 0, rounds: 0 };
    const html = renderToStaticMarkup(createElement(LifecycleBar, { status: statusCardOf(c.tf, c.status), next: viewOf(nextOf(c)), isAdmin: true, launchHere: true, summary }));
    const tag = /<span class="tag ([^"]*)" data-card-tag=""[^>]*>([\s\S]*?)<\/span>/.exec(html);
    if (!tag) throw new Error("the status card drew no tag");
    return { word: drawnWords(tag[2]).trim(), dot: tag[2].includes("<svg"), liveColour: tag[1] === STEP_TAG.live };
  },
  /** The Events list's word, as `/tournaments` asks it: the machine's step and the event's one phase. */
  listWord: (c: Cell) => listWordOf(stepOf(c.status), viewOf(nextOf(c))),
  /** The event bar's chip when no track is drawn above it, read off the bar as it is DRAWN, fed what the layout feeds it (`barStatusOf`). */
  barChip: (c: Cell) => {
    const html = renderToStaticMarkup(createElement(EventContextBar, { name: "zz", dates: "", course: "", city: "", status: barStatusOf(c.status, viewOf(nextOf(c))), canSwitch: false }));
    const tag = /<span class="tag ([^"]*)"[^>]*>([\s\S]*?)<\/span>/.exec(html);
    if (!tag) throw new Error("the event bar drew no chip");
    return { word: drawnWords(tag[2]).trim(), dot: tag[2].includes("<svg"), liveColour: tag[1] === STEP_TAG.live };
  },
  /** The Rounds timeline's chip, read as it is DRAWN. */
  timelineChip: (c: Cell) => {
    const html = renderToStaticMarkup(createElement(TimelineStep, { step: stepOf(c.status), next: viewOf(nextOf(c)) }));
    const tag = /<span class="tag ([^"]*)"[^>]*>([\s\S]*?)<\/span>/.exec(html);
    if (!tag) throw new Error("the timeline drew no chip");
    return { word: drawnWords(tag[2]).trim(), dot: tag[2].includes("<svg"), liveColour: tag[1] === STEP_TAG.live };
  },
  /** The Suspend play offer (`ConsolePlayStatus`), told the phase by the layout (`playStepFor`), as S2 wired it. */
  suspendOffered: (c: Cell) => consoleOffersPlayStop({ viewRole: "admin", step: playStepFor(nextOf(c)), suspended: c.tf.playSuspended, casualRound: false }),
};

const id = (c: Cell, inv: string) => `${c.family} · ${c.phase}${c.moment ? ` · ${c.moment}` : ""} · ${inv}`;
const GROUP_WORDS_OF = GROUP_WORDS;

/* ------------------------------------------------------------- (a) eventNext */

describe("(a) eventNext satisfies every invariant, in every cell", () => {
  for (const c of [...ALL_CELLS, ...LAUNCHED_LATER_ROUND_UNDATED, ...NOT_CLOSED, sheetTakenBack()]) {
    it(`${c.family} · ${c.phase}${c.moment ? ` · ${c.moment}` : ""}`, () => {
      const n = nextOf(c);
      const drawn = n.stops.filter((s) => s.group === n.count.group);
      // A1 one answer: the job's stop IS the Now.
      expect(n.now, "A1").toBe(c.phase === "complete" ? null : n.job.stop);
      // A2 the count is over the stops drawn; both figures; done never above required.
      expect(n.count.required + n.count.optional, "A2 drawn").toBe(drawn.length);
      expect(n.count.done, "A2 done").toBeLessThanOrEqual(n.count.required);
      expect(n.count.done, "A2 done = drawn done").toBe(drawn.filter((s) => s.required && (s.state === "done" || s.state === "not-used")).length);
      // The count says its optional stops, and an optional stop is never counted as required.
      expect(n.count.optional, "A2 optional").toBe(drawn.filter((s) => !s.required).length);
      if (n.count.optional > 0) expect(countWords(n.count), "A2 words").toMatch(/· \d+ optional$/);
      // From Upcoming on, no required set-up stop reads To do (Product Lead, 6 Dec).
      if (["upcoming", "live", "between-rounds", "play-over", "results-final", "complete"].includes(c.phase)) {
        for (const s of n.stops) if (s.group === "setup" && s.required) expect(["done", "not-used", "locked"], `A2 ${s.key}`).toContain(s.state);
      }
      // On a finished event no required set-up stop reads Not used, bar the tee times published without a sheet.
      if (c.phase === "complete") for (const s of n.stops) if (s.group === "setup" && s.required && s.key !== "setup-draw") expect(s.state, `A5 ${s.key}`).not.toBe("not-used");
      // A3 no To do (or Now, or Optional) under a lock.
      for (const s of n.stops) {
        const scope = s.group === "setup" ? STOP_SCOPE[s.key.replace(/^setup-/, "") as StopKey] : null;
        if (scope && c.status.locks[scope].locked) expect(["todo", "now", "optional"], `A3 ${s.key}`).not.toContain(s.state);
      }
      // A4 an optional stop whose window has shut reads Not used, never To do.
      for (const s of n.stops) if (!s.required && s.state === "todo") throw new Error(`A4 ${s.key} is optional and reads To do`);
      // A5 finished: every stop done or not used, nothing Now.
      if (c.phase === "complete") {
        expect(n.now, "A5").toBeNull();
        expect(n.stops.every((s) => s.state === "done" || s.state === "not-used"), "A5").toBe(true);
      }
      // A6 upcoming: no Suspend play, never "Live", a quiet wait, the sheet, or the day a later round still owes (a link, never a press
      // of the event: setting a day moves nothing live).
      if (c.phase === "upcoming") {
        expect(n.playStopOffered, "A6").toBe(false);
        expect(n.phaseWord, "A6").not.toMatch(/live/i);
        expect(n.job.quiet || n.job.key === "tee-sheet" || n.job.key === "schedule", "A6").toBe(true);
      }
      // A8 (F-WALK-1) Publish never says it waits while it is the Now, and says so only while a required stop before it is undone.
      const publish = n.stops.find((s) => s.key === "setup-publish");
      if (publish) {
        const undoneBefore = n.stops.some((s) => s.key !== "setup-publish" && s.group === "setup" && s.required && s.state !== "done");
        if (publish.state === "now") expect(publish.reason, "A8 Now").not.toMatch(/waits/i);
        if (/waits for the stops/i.test(publish.reason)) expect(undoneBefore, "A8 waits only when something before is undone").toBe(true);
        if (c.phase === "ready") expect(publish.reason, "A8 ready").toBe("");
      }
      // A7 exactly one Now (none at the end); no done stop after it in its own group (an interrupt is out of order by design).
      const nows = n.stops.filter((s) => s.state === "now");
      expect(nows, "A7").toHaveLength(c.phase === "complete" ? 0 : 1);
      // Set-up stops may be done out of order (teams made while entries are open), so the clause holds for Play and Finish.
      if (n.now !== null && !n.job.interrupt && n.stops[n.now].group !== "setup") {
        const g = n.stops[n.now].group;
        const after = n.stops.slice(n.now + 1).filter((s) => s.group === g && s.required);
        expect(after.some((s) => s.state === "done"), "A7 after").toBe(false);
      }
    });
  }
});

/* ------------------------------------------- (b) today's surfaces agree */

/** Cells that are red on today's main (`it.fails`). Delete an entry the day its slice turns the cell green. */
const RED_TODAY = new Set<string>([]);

const EXPECTED_RED = 0;
const INVARIANTS = ["A2 the denominator does not move when a flight is made", "A1 one answer", "A1 the card's press is the job", "A1 What's next's line is the job", "A2 count equals the stops drawn", "A3 no To do under a lock", "A4 a skipped optional stop is not To do", "A5 a finished event has no open stop", "A6 Upcoming is not Live, and has no Suspend play", "A6 the card's tag says the phase", "A7 one Now", "C8 tee times and the draw come before Publish", "A1 every stop is named in words", "A4 the Now is the job's stop and the count is its part", "A4 a step that does not hold launch is never the Now", "A6 Live is a day of play: the Events list, the event bar and the timeline say the card's word", "A6 Live is a day of play: the public board, the season list and the event page say the board's word"];

function cell(name: string, body: () => void) {
  (RED_TODAY.has(name) ? it.fails : it)(name, body);
}

describe("(b) every surface, as drawn today, names the same answer", () => {
  for (const c of [...ALL_CELLS, ...LAUNCHED_LATER_ROUND_UNDATED, ...NOT_CLOSED, sheetTakenBack()]) {
    const n = () => nextOf(c);
    const ph: Phase = c.phase;

    // The track (S2): its Now press is the job.
    cell(id(c, "A1 one answer"), () => {
      const track = SURFACES.track(c);
      expect(track.job.action).toBe(n().job.action);
    });

    // The card (S3): its press is the job. A status move (Publish, Make results final) is the machine's own move for that act, in the
    // machine's own words until S4 renames Launch; a room's job is a link in the job's words; a wait is no press.
    cell(id(c, "A1 the card's press is the job"), () => {
      const job = n().job;
      const card = SURFACES.card(c);
      const got = card.kind === "move" ? { press: card.act } : card.kind === "link" ? { go: card.label } : null;
      // Setting up with no interrupt pending, the card's one press is the machine's Launch (refused in place, its way out naming the job's
      // room), whatever room the job opens; an interrupt is its own door, Launch beside it (`launchOffered`).
      const want = c.status.nextAction?.kind === "launch" && !job.interrupt ? { press: "publish" } : !job.enabled ? null : job.door.kind === "press" ? { press: job.door.act } : job.door.kind === "go" && job.action ? { go: job.action } : null;
      expect(got).toEqual(want);
    });

    // What's next (S3): the event's line is the job's own words, or, when the machine refuses the job, the way out; none when complete.
    cell(id(c, "A1 What's next's line is the job"), () => {
      const job = n().job;
      const home = SURFACES.home(c).map((l) => l.action);
      const want = ph === "complete" ? [] : [job.enabled ? job.action : (job.wayOut?.says ?? null)];
      expect(home).toEqual(want);
    });

    // A1 (the Golf Product Lead, 10 Dec 2026): a stop is named in words, never by its address. The winners stop once read "/money",
    // the fallback of a room not in the menu; it reads the room's own name and lands where prizes are awarded today, with no hop.
    cell(id(c, "A1 every stop is named in words"), () => {
      const track = SURFACES.track(c);
      for (const s of track.steps) {
        const path = s.href.split(/[?#]/)[0];
        expect(s.label.startsWith("/"), `${s.key} reads "${s.label}"`).toBe(false);
        expect([s.href, path], s.key).not.toContain(s.label);
        expect(s.label.trim().length, s.key).toBeGreaterThan(0);
      }
      for (const s of track.steps.filter((x) => x.key === "winners")) {
        expect(s.label).toBe(NEW_ROOM_NAMES["/money"]);
        expect(s.label).toBe("Winners & money");
        expect(s.href, "A2 the winners press hops through /money").toBe(WINNERS_DOOR);
      }
      const award = n().job;
      if (award.key === "award") expect(award.door, "A2 the award job's door").toEqual({ kind: "go", href: WINNERS_DOOR });
    });

    // A4 one answer on the stepper itself: its Now is the job's own stop, and its head counts the part that stop is in. With the
    // card's press, What's next and the track's press above, every surface names one job in every cell.
    cell(id(c, "A4 the Now is the job's stop and the count is its part"), () => {
      const track = SURFACES.track(c);
      if (ph === "complete") {
        expect(track.now).toBeNull();
        return;
      }
      const stop = n().stops[n().job.stop!];
      expect(track.now, "the track has no Now").not.toBeNull();
      expect(track.steps[track.now!].key).toBe(stop.key);
      expect(track.steps[track.now!].label).toBe(stop.label);
      expect(track.count.group).toBe(stop.group);
      expect(track.countWords.startsWith(GROUP_WORDS_OF[stop.group])).toBe(true);
    });

    cell(id(c, "A2 count equals the stops drawn"), () => {
      const track = SURFACES.track(c);
      const drawn = track.groups.find((x) => x.key === track.count.group)!.steps;
      // Required and optional are counted APART, over the stops drawn in the Now's group, and the words say both.
      expect(track.count.required + track.count.optional).toBe(drawn.length);
      expect(track.count.done).toBe(drawn.filter((s) => !s.optional && (s.state === "done" || s.state === "not-used")).length);
      if (drawn.some((s) => s.optional)) expect(track.countWords).toMatch(/· \d+ optional$/);
    });

    if (c.family === "stroke" && ph === "ready") {
      cell(id(c, "A2 the denominator does not move when a flight is made"), () => {
        const count = (status: Cell["status"]) => trackFrom(eventNext({ status, facts: c.next, today: TODAY, day })!, status).count.required;
        const flighted = { ...c.status, setup: { ...c.status.setup, steps: c.status.setup.steps.map((x) => (x.key === "grouping" ? { ...x, done: true, optional: false } : x)) } };
        expect(count(flighted)).toBe(count(c.status));
      });
    }

    cell(id(c, "A3 no To do under a lock"), () => {
      const track = SURFACES.track(c);
      for (const s of track.steps) {
        const scope = s.group === "setup" ? STOP_SCOPE[s.key.replace(/^setup-/, "") as StopKey] : null;
        if (scope && c.status.locks[scope].locked) expect(["todo", "now", "optional"], s.key).not.toContain(s.state);
      }
    });

    cell(id(c, "A4 a skipped optional stop is not To do"), () => {
      const track = SURFACES.track(c);
      for (const s of track.steps) if (s.optional) expect(s.state, s.key).not.toBe("todo");
    });

    if (ph === "complete") {
      cell(id(c, "A5 a finished event has no open stop"), () => {
        const track = SURFACES.track(c);
        expect(track.steps.filter((s) => s.state !== "done" && s.state !== "not-used").map((s) => s.key)).toEqual([]);
        expect(track.now).toBeNull();
      });
    }

    if (ph === "upcoming") {
      cell(id(c, "A6 Upcoming is not Live, and has no Suspend play"), () => {
        const track = SURFACES.track(c);
        expect(track.phaseWord).not.toMatch(/live/i);
        expect(SURFACES.suspendOffered(c)).toBe(false);
        // The card's own tag too (12 Dec 2026): it said "Live", with the dot, under a title that said Upcoming.
        expect(SURFACES.cardTag(c)).toEqual({ word: "Upcoming", dot: false, liveColour: false });
      });
    }

    // The card's tag in EVERY cell: while launched with golf to play it is the event's one phase word, and the dot and the live colour are
    // for play under way. The machine's own words stay where they are right: setting up, play over, completed.
    cell(id(c, "A6 the card's tag says the phase"), () => {
      const tag = SURFACES.cardTag(c);
      expect(tag.word).toBe(c.status.step === "live" ? n().phaseWord : c.status.chip);
      expect(tag.dot).toBe(n().phase === "live");
      expect(tag.liveColour).toBe(n().phase === "live");
    });

    // "LIVE" IS SAID ONLY ON A DAY OF PLAY, IN EVERY PLACE (the Golf Product Lead, 11 Dec 2026). Organizer places say the status card's word
    // (`cardTagOf`): the Events list, the event bar with no track, the Rounds timeline. The dot and the live colour are for play under way.
    cell(id(c, "A6 Live is a day of play: the Events list, the event bar and the timeline say the card's word"), () => {
      const card = SURFACES.cardTag(c);
      const list = SURFACES.listWord(c);
      const bar = SURFACES.barChip(c);
      const line = SURFACES.timelineChip(c);
      expect(list.label, "the Events list").toBe(card.word);
      expect(list.tag === STEP_TAG.live, "the Events list colour").toBe(card.liveColour);
      expect(bar, "the event bar").toEqual(card);
      expect(line, "the Rounds timeline").toEqual(card);
      // And "Live" is never said by any of them off a day of play.
      const says = [list.label, bar.word, line.word].some((w) => /\bLive\b/.test(w));
      expect(says, "Live outside a day of play").toBe(c.status.step === "live" && n().phase === "live");
    });

    // The PUBLIC words, one function (`boardWordOf`), for the board chip, the member's season list and the event page's kicker: Live only on a
    // day of play with cards still out; Upcoming before the first day; Between rounds between days; All in with every card in; Final once closed.
    cell(id(c, "A6 Live is a day of play: the public board, the season list and the event page say the board's word"), () => {
      const phase = n().phase;
      const open = boardWordOf({ official: false, allIn: false, phase });
      const allIn = boardWordOf({ official: false, allIn: true, phase });
      const closed = boardWordOf({ official: true, allIn: true, phase });
      expect(closed.word, "a closed round is Final on any day").toBe(BOARD_WORDS.final);
      // The chip may say Final for the round on the board; the SENTENCE is about the event, so with golf still to play it is the scores so far.
      expect(closed.sentence, "final standings said with golf still to play").toBe(
        phase === "upcoming" || phase === "live" || phase === "between-rounds" ? "The scores so far." : "The final standings.",
      );
      expect(open.word === BOARD_WORDS.live, "Live, cards out").toBe(phase === "live");
      expect(open.kicker === "Live now", "the event page says Live now").toBe(phase === "live");
      if (phase === "upcoming" || phase === "ready" || phase === "setting-up") expect([open.word, open.dot, allIn.word]).toEqual([BOARD_WORDS.upcoming, "grey", BOARD_WORDS.upcoming]);
      if (phase === "between-rounds") expect([open.word, open.dot]).toEqual([BOARD_WORDS.between, "grey"]);
      if (phase === "live") expect([open.word, open.dot, allIn.word, allIn.dot]).toEqual([BOARD_WORDS.live, "accent", BOARD_WORDS.allIn, "accent"]);
      if (phase === "complete" || phase === "results-final") expect(open.word).toBe(BOARD_WORDS.final);
      // The member's season list says Final only when the EVENT is over, whatever the round on the board; the chip above keeps Final.
      const season = seasonWordOf({ official: true, allIn: true, phase });
      expect(season === BOARD_WORDS.final, "Final on the season list with golf to play").toBe(phase === "complete" || phase === "results-final");
      if (phase === "between-rounds") expect(season).toBe(BOARD_WORDS.between);
      if (phase === "play-over") {
        expect(season).toBe(BOARD_WORDS.allIn);
        // The last day gone by, not closed, a card still missing: never "Live", and never "All in" over a card that is not.
        expect([open.word, open.dot, open.kicker]).toEqual([BOARD_WORDS.unofficial, "grey", "Leaderboard"]);
      }
      if (phase === "live") {
        expect(season, "round 2's day, the board still on closed round 1").toBe(BOARD_WORDS.live);
        expect(seasonWordOf({ official: false, allIn: true, phase }), "every card of the day in").toBe(BOARD_WORDS.allIn);
        expect(seasonWordOf({ official: false, allIn: false, phase })).toBe(BOARD_WORDS.live);
      }
    });

    cell(id(c, "A7 one Now"), () => {
      const track = SURFACES.track(c);
      expect(track.steps.filter((s) => s.state === "now")).toHaveLength(ph === "complete" ? 0 : 1);
      const cur = track.steps[track.current];
      const group = track.groups.find((x) => x.steps.includes(cur))!;
      const after = group.steps.slice(group.steps.indexOf(cur) + 1).filter((s) => !s.optional);
      if (group.key !== "setup" && track.job.interrupt === false) expect(after.some((s) => s.state === "done")).toBe(false);
    });

    if (c.next.rounds.length > 0 && n().stops.some((s) => s.key === "setup-draw")) {
      cell(id(c, "C8 tee times and the draw come before Publish"), () => {
        const track = SURFACES.track(c);
        const draw = track.steps.findIndex((s) => s.key === "setup-draw");
        const publish = track.steps.findIndex((s) => s.key === "setup-publish");
        expect(draw).toBeGreaterThanOrEqual(0);
        expect(draw).toBeLessThan(publish);
      });
    }
  }

  it("the card's tag never loses a suspension: an event suspended before its day says both", () => {
    const live = { step: "live" as const, chip: "Live · Suspended", tag: STEP_TAG.live };
    expect(cardTagOf(live, { phase: "upcoming", phaseWord: "Upcoming" })).toEqual({ word: "Upcoming · Suspended", tag: "tag-neutral", dot: false });
    expect(cardTagOf(live, { phase: "live", phaseWord: "Live · Suspended" })).toEqual({ word: "Live · Suspended", tag: STEP_TAG.live, dot: true });
  });

  cell("all · C9 'Setup locked' appears nowhere", () => {
    expect(readSource("src", "components", "LifecycleBar.tsx")).not.toContain("Setup locked");
  });
});

/* ------------------------------------------- one function per audience, no second copy */

/**
 * "LIVE" IS SAID BY ONE FUNCTION PER AUDIENCE (docs/one-rule-one-place.md; the Golf Product Lead, 11 Dec 2026). The organizer's places read
 * `cardTagOf`, the public ones `boardWordOf`; none tests a date, a stored status or `STATUS_META` to choose the word, and none types the
 * words itself. A reader that grew its own copy would say "Live" over an empty board again.
 */
describe("the sweep: no place chooses the word itself", () => {
  const ORGANIZER = [
    ["src/app/(app)/tournaments/page.tsx", /listWordOf\(/],
    ["src/lib/domain/tournament-step.ts", /cardTagOf\(/],
    ["src/app/(app)/layout.tsx", /barStatusOf\(/],
    ["src/components/RoundsTimeline.tsx", /cardTagOf\(/],
    ["src/components/LifecycleBar.tsx", /cardTagOf\(/],
  ] as const;
  const PUBLIC = [
    ["src/components/PublicBoard.tsx", /boardWordOf\(/],
    ["src/lib/services/my-season.ts", /seasonWordOf\(/],
    ["src/app/live/[token]/event/page.tsx", /boardWordOf\(/],
  ] as const;
  const SOURCE = (p: string) => readSource(...p.split("/"));
  const WORDS = /["`](Live|Live now|Upcoming|Between rounds|All in|Final)["`]/;

  it("every organizer place calls the card's function and every public place the board's", () => {
    for (const [file, call] of [...ORGANIZER, ...PUBLIC]) expect(SOURCE(file), file).toMatch(call);
  });

  it("none of them types a phase word, reads STATUS_META, or asks the clock for it", () => {
    for (const [file] of [...ORGANIZER, ...PUBLIC]) {
      const src = SOURCE(file);
      expect(src, `${file} types a phase word`).not.toMatch(WORDS);
      expect(src, `${file} reads STATUS_META`).not.toContain("STATUS_META");
    }
    // The board stamps its own render time (`renderedAt`), which is not a day; the two readers that choose a word ask no clock.
    for (const [file] of PUBLIC.filter(([f]) => !f.endsWith("PublicBoard.tsx"))) expect(SOURCE(file), `${file} asks the clock`).not.toMatch(/new Date\(/);
  });

  it("CONTROL: the sweep sees a copy (the old board chip would fail it), and passes the shared call", () => {
    expect(WORDS.test('{board.official ? "Final" : board.allIn ? "All in" : "Live"}')).toBe(true);
    expect(WORDS.test("{word.word}")).toBe(false);
  });

  it("the board carries the event's phase, told the club's day", () => {
    expect(SOURCE("src/lib/services/live-board.ts")).toMatch(/phase: boardPhaseOf\(await eventNextFor\(eventId, state\.today\),/);
  });

  it("a board with scores on it is not Upcoming just because nobody pressed Launch", () => {
    expect(boardPhaseOf({ phase: "ready", play: "live" }, true)).toBe("live");
    expect(boardPhaseOf({ phase: "setting-up", play: "between-rounds" }, true)).toBe("between-rounds");
    // Played before launch and its day gone by: not Live either (N-NOTCLOSED).
    expect(boardPhaseOf({ phase: "ready", play: "play-over" }, true)).toBe("play-over");
    expect(boardPhaseOf({ phase: "ready", play: "live" }, false)).toBe("ready");
    // A launched event's phase is the machine's, untouched.
    expect(boardPhaseOf({ phase: "upcoming", play: "upcoming" }, true)).toBe("upcoming");
    expect(boardPhaseOf(null, true)).toBeNull();
  });

  it("the console leaderboard and the hand-scored round say the same word, from the same phase", () => {
    const board = SOURCE("src/app/(app)/leaderboard/default-board.tsx");
    expect(board).toMatch(/const boardNext = await eventNextFor\(event\.id, state\.today\)/);
    expect(board).toMatch(/playDay=\{!boardNext \|\| boardNext\.phase === "live"\}/);
    expect(SOURCE("src/components/ManualRoundBoard.tsx")).not.toMatch(/page-kicker">Live</);
    // A caller must say which: no default for `playDay`.
    expect(SOURCE("src/components/LiveRefresh.tsx")).toMatch(/playDay: boolean;/);
  });
});

describe("deleting an event stays on the Events list, never another event's Home", () => {
  it("lands on the list, with nothing of the name in the address", () => {
    const src = readSource("src", "app", "actions", "tournament.ts");
    expect(src).toMatch(/redirect\(AFTER_DELETE\)/);
    expect(AFTER_DELETE).toBe("/tournaments");
    expect(AFTER_DELETE).not.toContain("?");
  });

  it("the delete's cookie is marked Secure as the app's other cookies are, and the notice follows a later line", () => {
    expect(readSource("src", "app", "actions", "tournament.ts")).toMatch(/secure: SECURE_COOKIES,\s*httpOnly: false/);
    expect(readSource("src", "components", "DeletedNotice.tsx")).toMatch(/if \(line && line !== said\) setSaid\(line\)/);
  });

  it("the list is not loaded a casual round at a time, and a delete lands them on a tournament they run", () => {
    expect(readSource("src", "app", "(app)", "tournaments", "page.tsx")).toMatch(/if \(isMatch\(ev\.shape\) \|\| steps\.get\(ev\.id\)\?\.step !== "live"\) continue;/);
    expect(readSource("src", "app", "actions", "tournament.ts")).toMatch(/where: \{ id: \{ in: runs \}, shape: \{ not: "match" \} \}/);
  });

  it("every place an event is deleted from is the one action; the last event lands where the line is drawn", () => {
    // Both bins on the Events list (the row's and the confirm) call `deleteEvent`; no other screen deletes an event by hand.
    const switcher = readSource("src", "components", "EventSwitcher.tsx");
    expect(switcher.match(/deleteEvent\(e\.id\)/g)?.length).toBe(2);
    expect(readSource("src", "app", "actions", "tournament.ts").match(/purgeEvent\(eventId, \{ deliberate: true \}\)/g)?.length).toBe(1);
    // No event left: the session leaves nothing open, the line travels to /choose (the first-tournament screen), which draws it.
    const action = readSource("src", "app", "actions", "tournament.ts");
    expect(action).toMatch(/if \(!anchor\) redirect\("\/"\);/);
    expect(readSource("src", "app", "choose", "page.tsx")).toMatch(/<DeletedNotice line=\{\(await cookies\(\)\)\.get\(DELETED_COOKIE\)/);
  });

  it("the ruled sentences", () => {
    const base = { name: "zz Preview 12 Dec", players: 2, movedTo: "", noneLeft: false };
    expect(deletedLine(base)).toBe("“zz Preview 12 Dec” was deleted, with its 2 players and every score.");
    expect(deletedLine({ ...base, players: 1 })).toBe("“zz Preview 12 Dec” was deleted, with its 1 player and every score.");
    expect(deletedLine({ ...base, players: 0 })).toBe("“zz Preview 12 Dec” was deleted.");
    expect(deletedLine({ ...base, movedTo: "zz Spring Medal" })).toBe("“zz Preview 12 Dec” was deleted, with its 2 players and every score. You are now in “zz Spring Medal”.");
    expect(deletedLine({ ...base, players: 0, noneLeft: true })).toBe("“zz Preview 12 Dec” was deleted. Create a tournament to carry on.");
  });
});

/* ------------------------------ A4: a step that does not hold launch (GPL ruling, 10 Dec) */

/**
 * AN UNDATED LATER ROUND IS A WARNING AT LAUNCH, NEVER A BLOCKER (the Golf Product Lead, 10 Dec 2026). "Does this set-up step
 * stop launch?" has one answer, the machine's `holds` (`judgedSteps`); the track reads it as the card, the gate and the checklist
 * do. So with nothing holding, the job is Launch on every surface; the dialog warns of Round 2; Round 2's own Play stop says why.
 */
describe("A4 ready, a later round undated: Launch on every surface, the date said where it is put right", () => {
  for (const c of READY_LATER_ROUND_UNDATED) {
    it(`${c.family}`, () => {
      const n = nextOf(c);
      // The machine's own answer, which the cell must be built to: nothing holds, Launch is offered and pressable.
      expect(c.status.setup.current, "the fixture holds launch").toBeNull();
      expect(c.status.nextAction).toMatchObject({ kind: "launch", enabled: true });
      // The track: Launch is the job and its stop is the Now; Rounds & formats reads Done; no other set-up stop is open.
      expect(n.phase).toBe("ready");
      expect(n.job.key).toBe("publish");
      expect(n.job.enabled).toBe(true);
      expect(n.stops[n.now!].key).toBe("setup-publish");
      expect(n.stops.find((s) => s.key === "setup-rounds")?.state).toBe("done");
      expect(n.stops.filter((s) => s.group === "setup" && s.key !== "setup-publish" && (s.state === "todo" || s.state === "now")).map((s) => s.key)).toEqual([]);
      // The track as drawn, the card and What's next name the same job.
      const track = SURFACES.track(c);
      expect(track.steps[track.now!].key).toBe("setup-publish");
      expect(cardPressOf(c.status.nextAction, legacyJobShape(n.job))).toMatchObject({ kind: "move", action: { kind: "launch" } });
      expect(SURFACES.card(c)).toMatchObject({ kind: "move", act: "publish" });
      expect(SURFACES.home(c).map((l) => l.action)).toEqual([n.job.action]);
      // The warning at the press names Round 2 and its missing day, and launch is not refused.
      const dialog = launchDialogOf(c.status, false);
      expect(dialog.refusal).toBeNull();
      expect(JSON.stringify(dialog.warnings)).toMatch(/Round 2 has no (day|date)/);
      // Round 2's Play stop says the need in the machine's own words.
      const need = c.status.rounds.find((r) => r.id === "r2")!.needs.find((x) => x.key === "date")!;
      expect(need.holds).toBe(false);
      expect(n.stops.find((s) => s.key === "round-r2")?.reason).toBe(needSentence("Round 2", need));
    });
  }
});

describe("A4 ready, no tee times saved: Launch is the Now, the Tee times & draw stop reads Done and says what it owes", () => {
  it("stroke", () => {
    const c = READY_NO_TEE_TIMES;
    const need = c.status.rounds[0].needs.find((x) => x.key === "teeSheet");
    // The machine's own answer, which the cell must be built to: the tee times are owed, they hold nothing, Launch is offered.
    expect(need?.holds).toBe(false);
    expect(c.status.setup.current, "the fixture holds launch").toBeNull();
    expect(c.status.nextAction).toMatchObject({ kind: "launch", enabled: true });
    const n = nextOf(c);
    expect(n.phase).toBe("ready");
    expect(n.job.key).toBe("publish");
    expect(n.stops[n.now!].key).toBe("setup-publish");
    const draw = n.stops.find((s) => s.key === "setup-draw")!;
    expect(draw.state).toBe("done");
    expect(draw.reason).toMatch(/has no tee times/);
    expect(SURFACES.card(c)).toMatchObject({ kind: "move", act: "publish" });
    expect(SURFACES.home(c).map((l) => l.action)).toEqual([n.job.action]);
  });

  it("stroke, the course has no tees (J27): Event details reads Done and keeps the to-do beside it", () => {
    const c = readyNoTees();
    const step = c.status.setup.steps.find((s) => s.key === "event")!;
    expect(step).toMatchObject({ done: false, holds: false });
    const n = nextOf(c);
    expect(n.job.key).toBe("publish");
    expect(n.stops.find((s) => s.key === "setup-details")).toMatchObject({ state: "done", reason: step.missing });
  });
});

describe("A4 a step that does not hold launch is never the Now (every cell, and the undated ones)", () => {
  for (const c of [...ALL_CELLS, ...READY_LATER_ROUND_UNDATED]) {
    it(id(c, "A4 a step that does not hold launch is never the Now") + (c.tf.rounds.length > 1 && c.next.rounds.some((r) => r.day === "") ? " (a later round undated)" : ""), () => {
      const n = nextOf(c);
      for (const [stop, step] of [["setup-details", "event"], ["setup-rounds", "stages"]] as const) {
        const machine = c.status.setup.steps.find((s) => s.key === step);
        const drawn = n.stops.find((s) => s.key === stop);
        if (!machine || !drawn || machine.holds) continue;
        // Its own waits (the tees not chosen) aside, a step that holds nothing reads Done, never To do, Now or Locked.
        if (stop === "setup-details" && c.next.teesChosen === false) continue;
        expect(["todo", "now", "locked"], `${stop} holds nothing and reads ${drawn.state}`).not.toContain(drawn.state);
      }
      // With nothing holding, entries closed and the draw made, the job is Launch.
      const entriesDone = n.stops.find((s) => s.key === "setup-entries")?.state === "done";
      const drawDone = (n.stops.find((s) => s.key === "setup-draw")?.state ?? "done") === "done";
      if (c.status.step === "setting-up" && c.status.setup.current === null && entriesDone && drawDone) expect(n.job.key).toBe("publish");
    });
  }

  it("CONTROL: the undated cells are seen, and a step that holds launch is still To do (a cell with no dates)", () => {
    expect(READY_LATER_ROUND_UNDATED).toHaveLength(2);
    const undated = { ...READY_LATER_ROUND_UNDATED[0] };
    const status = tournamentStatus({ ...undated.tf, dated: false });
    const n = eventNext({ status, facts: undated.next, today: TODAY, day })!;
    expect(status.setup.steps.find((s) => s.key === "event")?.holds).toBe(true);
    expect(n.stops.find((s) => s.key === "setup-details")?.state).toBe("now");
  });
});

/**
 * THE EVENT'S DAY IS ROUND 1'S DAY (12 Dec 2026): Event details dates the event, and a one-round event's round is never dated on its
 * own. Home read only the round's own day, so after Launch it said "nothing to do until then" over a tee sheet nobody had published.
 * The days here come from the rule the service reads (`playingRoundDays`); `the-next-job-reads-real-rows.audit.test.ts` holds the service to it.
 */
describe("the event's day is lent to the first playing round, and to no other", () => {
  const AHEAD = "2026-11-09"; // six days after TODAY
  const told = (c: Cell, startOn: string, playedOn: readonly string[], published = false) => {
    const days = playingRoundDays(c.tf.rounds.map((r, i) => ({ id: r.id, playedOn: playedOn[i] ?? "" })), startOn);
    const open = c.tf.rounds.find((r) => !r.closed)!;
    const facts = {
      ...c.next,
      startOn,
      endOn: startOn,
      nextSheet: { roundId: open.id, round: open.label, day: days.get(open.id) ?? "", published },
      rounds: c.next.rounds.map((r) => ({ ...r, day: days.get(r.id) ?? "" })),
    };
    // The machine reads the same rows: the event's day, and each round's own.
    const status = tournamentStatus({ ...c.tf, startOn, endOn: startOn, rounds: c.tf.rounds.map((r, i) => ({ ...r, playedOn: playedOn[i] ?? "" })) });
    return { days, n: eventNext({ status, facts, today: TODAY, day })! };
  };

  const stroke = ALL_CELLS.find((c) => c.family === "stroke" && c.phase === "upcoming")!;

  it("the event dated, the round blank: Publish Round 1's tee times, for the event's day, and still Upcoming", () => {
    const { n } = told(stroke, AHEAD, []);
    expect(n.phase).toBe("upcoming");
    expect(n.job).toMatchObject({ key: "tee-sheet", action: "Publish Round 1's tee times", quiet: false, text: `Round 1 tee sheet for ${day(AHEAD)} is not published` });
  });

  it("the event dated and the round dated differently: the round's own day wins", () => {
    const { n } = told(stroke, AHEAD, ["2026-11-10"]);
    expect(n.job.key).toBe("tee-sheet");
    expect(n.job.text).toContain(day("2026-11-10"));
    expect(n.job.text).not.toContain(day(AHEAD));
  });

  it("a second round nobody dated borrows no day, so it is never asked for a sheet on the event's first day", () => {
    const between = LAUNCHED_LATER_ROUND_UNDATED.find((c) => c.family === "stroke" && c.phase === "between-rounds")!;
    const { days, n } = told(between, AHEAD, []);
    expect([days.get("r1"), days.get("r2")]).toEqual([AHEAD, ""]);
    expect(n.job).toMatchObject({ key: "schedule", roundId: "r2" });
  });

  it("no day anywhere: not Live (nobody said when), no sheet asked for, and the way in to scoring stays open", () => {
    const { days, n } = told(stroke, "", []);
    expect([...days.values()]).toEqual([""]);
    expect(n.phase).toBe("upcoming");
    expect(n.job).toMatchObject({ key: "cards", action: "Open score entry", text: "Round 1 has no scores in yet" });
  });

  it("the day itself: a blank round is played on the event's day, so the event is Live, not waiting", () => {
    const { n } = told(stroke, TODAY, [], true);
    expect(n.phase).toBe("live");
    expect(n.job.key).toBe("cards");
    // Its saved sheet not out and nobody started: the tee times first, still Live (12 Dec 2026).
    const owed = told(stroke, TODAY, []).n;
    expect([owed.phase, owed.job.key, owed.job.quiet]).toEqual(["live", "tee-sheet", false]);
  });
});

/* ------------------------------------------ "the Now is refused", one answer */

describe("the Now is refused: one answer on the rail, the Now line and Home's mark (M6)", () => {
  const PRESS = { mayPress: true, archived: null, homeShown: true, publish: { enabled: true }, shut: [] as string[] };
  /** The three places that say it, each read from what it hands on. */
  const said = (n: EventNext, c: Cell) => {
    const track = trackFrom(n, c.status);
    const cur = track.steps[track.current];
    const ticks = homeTotals(n).flatMap((t) => t.ticks);
    return {
      rail: track.phases.some((p) => p.state === "held"),
      line: nowOn("/dashboard", { now: n.now, job: n.job }, PRESS).refused,
      mark: ticks.some((t) => t.state === "refused"),
      // Where each CAN say it: the rail marks a Now stop that reads Now; the mark is drawn on the Now stop (a cell past the most draws none).
      railCan: n.now !== null && cur.state === "now",
      markCan: n.now !== null && n.stops.filter((x) => x.group === n.stops[n.now as number].group).length <= MOST_TICKS,
    };
  };
  /** The same event with the machine's press turned off (as it refuses a launch or a completion), the way `event-next.test.ts` does. */
  const offOf = (c: Cell, why: string | null): EventNext | null =>
    c.status.nextAction ? eventNext({ status: { ...c.status, nextAction: { ...c.status.nextAction, enabled: false, disabledBecause: why, wayOut: null } }, facts: c.next, today: TODAY, day }) : null;
  const CELLS = [...ALL_CELLS, ...NOT_CLOSED, ...READY_LATER_ROUND_UNDATED, READY_NO_TEE_TIMES, readyNoTees()];
  const agree = (n: EventNext, c: Cell) => {
    const refused = jobRefused(n.job);
    const s = said(n, c);
    expect(s.line, "the Now line").toBe(refused);
    expect(s.rail, "the rail").toBe(refused && s.railCan);
    expect(s.mark, "Home's mark").toBe(refused && s.markCan);
    return refused;
  };

  for (const c of CELLS) {
    it(`${c.family} · ${c.phase}${c.moment ? ` · ${c.moment}` : ""}: as it is, the press off with a sentence, and off with none`, () => {
      agree(nextOf(c), c);
      for (const why of ["zz the machine says no.", null]) {
        const off = offOf(c, why);
        if (off) agree(off, c);
      }
    });
  }

  it("CONTROL: the rows above pass on something: a free Now, and a refused one that the rail and the mark both say", () => {
    expect(CELLS.map((c) => jobRefused(nextOf(c).job))).toContain(false);
    const ready = CELLS.find((c) => c.family === "stroke" && c.phase === "ready" && !c.moment)!;
    const off = offOf(ready, "zz the machine says no.")!;
    expect(jobRefused(off.job)).toBe(true);
    expect(said(off, ready)).toMatchObject({ rail: true, line: true, mark: true });
  });

  it("a job the machine turned off with NO sentence is refused in all three: held on the rail, never 'now' on Home", () => {
    const ready = CELLS.find((c) => c.family === "stroke" && c.phase === "ready" && !c.moment)!;
    const wordless = offOf(ready, null)!;
    expect(wordless.job, "CONTROL: off, and no sentence").toMatchObject({ enabled: false, refusal: null });
    expect(said(wordless, ready)).toMatchObject({ rail: true, line: true, mark: true });
    expect(homeTotals(wordless).flatMap((t) => t.ticks).filter((t) => t.state === "now")).toEqual([]);
  });

  it("the answer is asked, never written again: the three files call jobRefused and none tests enabled for itself", () => {
    for (const f of ["home-card", "lifecycle-track", "now-press"]) {
      const src = readSource(`src/lib/domain/${f}.ts`);
      expect(src, f).toMatch(/refused(?::| =) jobRefused\((?:next\.)?job\)/);
      expect(src, f).not.toMatch(/refused\b[^;\n]*!\s*(?:next\.)?job\.enabled/);
    }
    // The rule is in the frame's leaf, which has no value import, so asking it sends a browser nothing more.
    expect(readSource("src/lib/domain/now-press.ts").replace(/\s+/g, " ")).toContain('export function jobRefused(job: Pick<NextJob, "enabled">): boolean { return !job.enabled; }');
  });
});

/* ----------------------------------------------- the ratchet and its control */

describe("the ratchet", () => {
  it("counts the red cells; the count can only fall and must be 0 by S6", () => {
    // Raise this number never. Each slice that wires a surface lowers it in the same PR.
    expect(RED_TODAY.size).toBe(EXPECTED_RED);
  });

  it("every red cell names a real cell (a typo would silently turn one green)", () => {
    const names = new Set<string>(["all · C9 'Setup locked' appears nowhere"]);
    for (const c of ALL_CELLS) for (const inv of INVARIANTS) names.add(id(c, inv));
    for (const r of RED_TODAY) expect(names.has(r), r).toBe(true);
  });

  it("a round nobody closed: the job is to close THAT round wherever its day has gone by, and Suspend play is for a day of play (N-NOTCLOSED)", () => {
    const by = (moment: string) => {
      const c = NOT_CLOSED.find((x) => x.moment === moment)!;
      return { c, n: nextOf(c), card: SURFACES.cardTag(c), track: SURFACES.track(c) };
    };
    const ahead = by("Round 1 not closed, Round 2 to come");
    expect([ahead.card.word, ahead.n.job.action, ahead.track.job.action, ahead.n.playStopOffered]).toEqual(["Between rounds", "Close Round 1", "Close Round 1", false]);
    expect(ahead.c.status.chipDetail, "no line under Between rounds").toBe("");
    const last = by("the only round not closed");
    expect([last.card.word, last.n.job.action, last.n.playStopOffered]).toEqual(["Play over", "Close Round 1", false]);
    expect(last.n.job.door).toEqual({ kind: "go", href: "/stages?round=r1&open=close" });
    expect(last.n.job.text).toBe("Round 1 · all 8 cards in");
    // A card missing once the day has gone by is still a round to close (the close itself asks about the card), never "Open score entry".
    const short = by("the only round not closed, a card missing").n.job;
    expect([short.text, short.action]).toEqual(["Round 1 · 6 of 8 cards in", "Close Round 1"]);
    const typed = by("a card typed today");
    expect([typed.card.word, typed.n.playStopOffered]).toEqual(["Live", true]);
    expect(by("suspended yesterday, scores today").card.word).toBe("Live · Suspended");
    const tie = by("a tie decided last week, none today");
    expect([tie.card.word, tie.n.job.quiet, tie.n.job.action]).toEqual(["Between rounds", true, null]);
    expect(by("a tie decided today").card.word).toBe("Live");
  });

  it("the line under Play over says which round is still open, on the card, the bar and the timeline", () => {
    const c = NOT_CLOSED.find((x) => x.moment === "the only round not closed")!;
    const summary = { name: "zz", dates: "", course: "", format: "", overall: "", players: 0, flights: 0, rounds: 0 };
    const card = renderToStaticMarkup(createElement(LifecycleBar, { status: statusCardOf(c.tf, c.status), next: viewOf(nextOf(c)), isAdmin: true, launchHere: true, summary }));
    const line = renderToStaticMarkup(createElement(TimelineStep, { step: stepOf(c.status), next: viewOf(nextOf(c)) }));
    for (const html of [card, line]) {
      expect(html).toContain("Round 1 is still open");
      expect(html).not.toContain("results not released");
    }
    expect(barStatusOf(c.status, viewOf(nextOf(c))).detail).toBe("Round 1 is still open");
  });

  it("the sweep sees the cells it should: 31 of 32 (a knockout is never between rounds)", () => {
    expect(ALL_CELLS).toHaveLength(31);
  });

  it("the A1 cell meets a winners stop (control: the fixtures offer prizes somewhere, so the cell is not passing on nothing)", () => {
    const winners = ALL_CELLS.flatMap((c) => trackFrom(nextOf(c), c.status).steps.filter((s) => s.key === "winners"));
    expect(winners.length).toBeGreaterThan(0);
  });

  it("the prizes page holds the place the winners door lands on (A2)", () => {
    expect(WINNERS_DOOR).toBe("/prizes#winners");
    expect(readSource("src", "app", "(app)", "prizes", "page.tsx")).toContain('id="winners"');
  });
});

