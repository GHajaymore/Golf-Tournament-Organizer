import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { eventNext, countWords, type EventNext, type EventNextFacts } from "../domain/event-next";
import { publishTimesAct } from "../domain/launch-words";
import { stopWord } from "../domain/lifecycle-words";
import { pressOf } from "../domain/next-press";
import { nowOn } from "../domain/now-press";
import { trackFrom } from "../domain/lifecycle-track";
import { ALL_CELLS, CELL_FAMILIES, NOT_CLOSED, TODAY, cellOf, day, type Cell, type CellFamily } from "../domain/__tests__/event-next-fixtures";
import { WHOLE_TREE_SWEEP_TIMEOUT, readSource } from "./source";

/**
 * THE TRACK, THE STATUS CARD AND THE BUTTONS SAY ONE THING (18 Dec 2026). `one-answer-every-state.spec.ts` and `one-answer-families.spec.ts`
 * read the desktop home of a medal, a knockout, a league and a cup state by state and found the surfaces at odds. Each cause is held here,
 * worked from what a secretary reads on the screen, not from the code that writes it:
 *
 *   - the figures over the stops against the words on the stops ("4 of 5 done" over six stops that all read as required);
 *   - the card beside a track that holds the button: it says the same job, never only "Setting up";
 *   - entries open: the one button is the way in to the entries, and Publish is the second;
 *   - a week and a session nobody made a tee sheet for wait for the day, they are not asked for one;
 *   - a round whose every match is finished is closed, and one with a match still on is not asked to be.
 */
const nextOf = (c: Cell, facts: Partial<EventNextFacts> = {}): EventNext => eventNext({ status: c.status, facts: { ...c.next, ...facts }, today: TODAY, day })!;
const named = (c: Cell) => `${c.family} · ${c.phase}${c.moment ? ` · ${c.moment}` : ""}`;
const CELLS = [...ALL_CELLS, ...NOT_CLOSED];
/** The card on Home, where the track above it holds Launch. */
const cardOnHome = (c: Cell) => pressOf(nextOf(c).job, c.status.nextAction, false, false);

describe("the words on the stops add up to the figures over them", () => {
  for (const c of CELLS) {
    it(named(c), () => {
      const n = nextOf(c);
      const figures = /(\d+) of (\d+) done(?: · (\d+) optional)?$/.exec(countWords(n.count))!;
      const words = n.stops.filter((s) => s.group === n.count.group).map((s) => stopWord(s.state, !s.required));
      // Counted as a reader counts them: whatever says neither "optional" nor "not used" is one the event cannot do without.
      expect(words.filter((w) => !/optional|not used/i.test(w)).length, words.join(" / ")).toBeLessThanOrEqual(Number(figures[2]));
      expect(words.filter((w) => /optional/i.test(w)).length).toBeLessThanOrEqual(Number(figures[3] ?? 0));
      // Nobody reads a required stop as one to leave out: while setting up, where nothing is "Not used" yet, the two counts are exact.
      if (c.phase === "setting-up" || c.phase === "ready") {
        expect(words.filter((w) => !/optional/i.test(w)).length, words.join(" / ")).toBe(Number(figures[2]));
        expect(words.filter((w) => /optional/i.test(w)).length, words.join(" / ")).toBe(Number(figures[3] ?? 0));
      }
    });
  }

  it("a finished optional stop says both; one left alone says it once", () => {
    expect(stopWord("done", true)).toBe("Done · optional");
    expect(stopWord("done", false)).toBe("Done");
    expect(stopWord("now", true)).toBe("Now · optional");
    expect(stopWord("optional", true)).toBe("Optional");
    expect(stopWord("not-used", true)).toBe("Not used");
  });
});

describe("the card beside a track that holds the button", () => {
  for (const family of CELL_FAMILIES) {
    it(`${family}, ready: the card says the job the track's button does`, () => {
      const c = cellOf(family, "ready")!;
      const press = cardOnHome(c);
      expect(press.kind).toBe("move");
      expect(press.text, "a card that says nothing says only Setting up").not.toBe("");
      expect(press.text).toBe(nextOf(c).job.text);
    });

    it(`${family}, entries open: the card's button is See entries, and nothing is pressed for it in a room's strip`, () => {
      const c = cellOf(family, "setting-up")!;
      expect(cardOnHome(c)).toMatchObject({ kind: "link", label: "See entries", href: "/registration" });
      // Where this card holds Launch itself it still holds it: the press is the move, with the wait said beside it.
      const { job } = nextOf(c);
      expect(job.text).toMatch(/^Entries close /);
      expect(pressOf(job, c.status.nextAction, false, true)).toMatchObject({ kind: "move", act: "publish", text: job.text });
      const track = trackFrom(nextOf(c), c.status);
      const press = { mayPress: true, archived: null, homeShown: true, publish: {}, shut: [] };
      for (const here of ["/registration", "/courses", "/dashboard"]) expect(nowOn(here, track, press), here).toMatchObject({ drawn: false, offer: true });
    });

    it(`${family}, nobody entered yet: the card beside the track's Publish still says what is missing`, () => {
      const c = cellOf(family, "setting-up")!;
      const { job } = nextOf(c, { confirmed: 0 });
      expect(job.text).not.toBe("");
      expect(pressOf(job, c.status.nextAction, false, false)).toMatchObject({ kind: "move", act: "publish", text: job.text });
    });
  }
});

describe("a sheet nobody made", () => {
  const upcoming = (family: CellFamily, saved: boolean | undefined) => {
    const c = cellOf(family, "upcoming")!;
    return nextOf(c, { nextSheet: { ...c.next.nextSheet!, published: false, ...(saved === undefined ? {} : { saved }) } }).job;
  };
  it("a league's week and a cup's session wait for the day", () => {
    for (const family of ["league", "teamCup"] as const) {
      const job = upcoming(family, false);
      expect(job, family).toMatchObject({ key: "waiting", action: null, quiet: true });
      expect(job.text, family).toMatch(/ tees off .+ · nothing to do until then$/);
    }
  });
  it("a medal's field has to be told its times, so the sheet is still the job", () => {
    expect(upcoming("stroke", false).key).toBe("tee-sheet");
  });
  it("a sheet that is made and players cannot see is owed everywhere, and so is one nobody said is missing", () => {
    for (const family of ["stroke", "league", "teamCup"] as const) {
      expect(upcoming(family, true).key, family).toBe("tee-sheet");
      expect(upcoming(family, undefined).key, family).toBe("tee-sheet");
    }
  });
  it("a week's and a session's times are named as a round's are", () => {
    expect(publishTimesAct("Week 2")).toBe("Publish Week 2's tee times");
    expect(publishTimesAct("Session 1")).toBe("Publish Session 1's tee times");
    expect(publishTimesAct("Round 3")).toBe("Publish Round 3's tee times");
    expect(publishTimesAct("The Autumn Final")).toBe("Publish the tee times");
  });
});

describe("closing a round of matches", () => {
  const live = (unit: "matches" | "ties", certified: number, over: { closed?: boolean; total?: number } = {}) => {
    const c = cellOf("teamCup", "live")!;
    return nextOf(c, { board: { ...c.next.board!, round: "Session 1", unit, certified, total: over.total ?? 4, closed: over.closed ?? false } }).job;
  };
  it("every match finished: the job is to close it, in the family's own word", () => {
    expect(live("matches", 4)).toMatchObject({ key: "close", action: "Close Session 1" });
    expect(live("matches", 4).text).toBe("Session 1 · every match is finished");
  });
  it("a match still on: nothing on the line tells anybody to close it", () => {
    const job = live("matches", 3);
    expect(job.key).not.toBe("close");
    expect(`${job.text} ${job.action ?? ""}`).not.toMatch(/\bClose (Round|Week|Session)\b/);
  });
  it("a board of ties, an empty one and a closed one are not asked for", () => {
    expect(live("ties", 4).key).not.toBe("close");
    expect(live("matches", 0, { total: 0 }).key).not.toBe("close");
    expect(live("matches", 4, { closed: true }).key).not.toBe("close");
  });
  it("no stop of any cell names the press while the round is still being played", () => {
    for (const c of CELLS) {
      const n = nextOf(c);
      for (const s of n.stops) if (s.group === "play" && n.job.key !== "close") expect(s.reason, `${named(c)} ${s.key}`).not.toMatch(/\bClose (Round|Week|Session) \d/);
    }
  });
  // The stop that is the Now says the job's own line, so the line of a round under way is read where something else is the Now.
  it("with an entry to approve first, the round under way says what closing it waits for, where it has the tick, and names no press", () => {
    for (const family of CELL_FAMILIES) {
      const n = nextOf(cellOf(family, "live")!, { awaitingApproval: 1 });
      expect(n.job.key, family).toBe("entries");
      const underWay = n.stops.filter((s) => s.group === "play" && /^(Under way|Part played)\b/.test(s.reason));
      expect(underWay.length, family).toBeGreaterThan(0);
      for (const s of underWay) {
        expect(s.reason, `${family} ${s.key}`).not.toMatch(/\bClose (Round|Week|Session) \d/);
        // An open knockout has no tick to close it with; every other round of these cells has (`closingTickShown`).
        if (/nockout$/.test(family)) expect(s.reason, `${family} ${s.key}`).toMatch(/^(Under way|Part played)\.$/);
        else expect(s.reason, `${family} ${s.key}`).toMatch(/It can be closed once /);
      }
    }
  });
});

describe("one place makes a stop's word", () => {
  const SRC = join(process.cwd(), "src");
  /** A menu section's state, which is not a stop of the track and has no optional. */
  const SECTION_HEADING = "components/NavSections.tsx";
  const HOME = "lib/domain/lifecycle-words.ts";
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) return entry === "__tests__" || entry === "node_modules" ? [] : files(full);
      return /\.tsx?$/.test(entry) ? [full] : [];
    });
  /** A component that looks a stop's state up for itself draws "Done" where the menu says "Done · optional". */
  const looksUpItself = (src: string) => src.split("STATE_WORD[").length > 1;

  it(
    "no component looks a stop's state up for itself",
    () => {
      const all = files(join(SRC, "components")).concat(files(join(SRC, "app")));
      const found = all.map((f) => relative(SRC, f).split(sep).join("/")).filter((f) => looksUpItself(readSource("src", ...f.split("/"))));
      expect(all.length).toBeGreaterThan(200);
      // CONTROL: the one named exception is found, so the search does find a look-up; nothing else may be.
      expect(found).toEqual([SECTION_HEADING]);
      expect(looksUpItself(readSource("src", ...HOME.split("/")))).toBe(true);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );
});
