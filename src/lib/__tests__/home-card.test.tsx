import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HomeCard } from "@/components/home/HomeCard";
import { HOME_CSS } from "@/components/home/home-sheet";
import { HOME_JOB_ID, HOME_WAITING, HomeJob } from "@/components/home/HomeJob";
import { PublishNow } from "@/components/home/PublishNow";
import { CONSOLE_SCREENS, mergesShown } from "@/lib/domain/console-merges";
import { GROUP_WORDS, PHASE_WORDS, eventNext, stopFamilyOf, type EventNext, type StopGroup } from "@/lib/domain/event-next";
import { MOST_TICKS, homeFacts, homeKicker, homeTitle, homeTotals, roundNow, roundNowWords, type HomeFactsInput } from "@/lib/domain/home-card";
import { STATE_WORD } from "@/lib/domain/lifecycle-words";
import { ARCHIVED_SAYS, jobRefused, nowOn } from "@/lib/domain/now-press";
import { PUBLISH_NOW } from "@/lib/domain/publish-lines";
import { ALL_CELLS, TODAY, cellOf, day, type Cell } from "@/lib/domain/__tests__/event-next-fixtures";
import { broughtBy, fileOf, type Tree } from "./late-parts";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { withoutTags } from "./without-tags";

/**
 * HOME'S CARD, IN EVERY STATE OF THE DESIGN'S SECTION 1 (K7 piece H1: the band, the facts, the totals, the foot).
 *
 * One invented event per family and phase (`ALL_CELLS`, the cells the one-answer sweep reads), drawn as the page draws it. What
 * the card says is held to `eventNext` by ANOTHER ROUTE than the card takes: the figures are counted here from the stops by hand,
 * and the words are read off the answer itself. Then the switch: `home` is "building", so nobody's Home is this card, and the
 * card brings today's Home no script and no sheet.
 *
 * Every name is invented.
 */

const CLUB = "zz-Home Heathfold Golf Club";
const COURSE = "zz Heathfold Old";
const NAME = "zz-Home Winter Medal";

const nextOf = (c: Cell): EventNext => eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;

/** The facts as the page hands them, for a cell: nothing the card decides. */
const factsInput = (c: Cell, n: EventNext, over: Partial<HomeFactsInput> = {}): HomeFactsInput => ({
  next: n,
  family: stopFamilyOf(c.status.family)!,
  dates: "14 Nov 2026",
  firstTee: "8:00 AM",
  field: c.tf.confirmed,
  par: 72,
  cards: { inNow: c.tf.confirmed, of: c.tf.confirmed },
  format: "Stroke play",
  playBy: "21 Nov",
  teams: ["zz Reds", "zz Blues"],
  matches: 8,
  ...over,
});

/** The card as the page sends it: its sheet, then the card. */
const sent = (c: Cell, n: EventNext = nextOf(c), over: Partial<Parameters<typeof HomeCard>[0]> = {}) =>
  renderToStaticMarkup(<HomeCard club={homeKicker(CLUB, COURSE)} name={NAME} next={n} facts={homeFacts(factsInput(c, n))} staff {...over} />);
/** The card alone, without its sheet: the sheet's text names the look and the card's own classes many times. */
const cardOf = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, "");
const draw = (c: Cell, n: EventNext = nextOf(c), over: Partial<Parameters<typeof HomeCard>[0]> = {}) => cardOf(sent(c, n, over));
/** As React writes a word into an attribute. */
const inAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const count = (html: string, piece: string) => html.split(piece).length - 1;
const text = (html: string) => withoutTags(html.replace(/<style>[\s\S]*?<\/style>/g, ""), " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

/** The count, by hand from the stops: a required stop is done when it reads Done or Not used. Not the card's route (`groupCount`). */
function byHand(n: EventNext, group: StopGroup): { done: number; required: number; optional: number } {
  let done = 0;
  let required = 0;
  let optional = 0;
  for (const s of n.stops) {
    if (s.group !== group) continue;
    if (!s.required) optional += 1;
    else {
      required += 1;
      if (s.state === "done" || s.state === "not-used") done += 1;
    }
  }
  return { done, required, optional };
}

const GROUPS: readonly StopGroup[] = ["setup", "play", "finish"];

describe("Home's card says what eventNext says, in every family and phase", () => {
  it("CONTROL: the cells are all there (four families, every phase a family has)", () => {
    expect(ALL_CELLS.length).toBeGreaterThanOrEqual(31);
    expect(new Set(ALL_CELLS.map((c) => c.phase)).size).toBe(8);
    expect(new Set(ALL_CELLS.map((c) => stopFamilyOf(c.status.family))).size).toBe(4);
  });

  for (const c of ALL_CELLS) {
    const n = nextOf(c);
    const html = draw(c, n);
    const words = text(html);

    describe(`${c.family}, ${c.phase}`, () => {
      it("the band: one h1, the event's name and its phase word; the chip says the phase again, with a light only while Live", () => {
        expect(count(html, "<h1")).toBe(1);
        expect(html).toMatch(new RegExp(`<h1 class="c-title">${NAME} · ${n.phaseWord}</h1>`));
        expect(html).toContain(`data-home-phase="${n.phase}"`);
        expect(html).toMatch(new RegExp(`<span class="h-chip"[^>]*>(?:<i class="h-light" aria-hidden="true"></i>)?${n.phaseWord}</span>`));
        expect(count(html, "h-light"), "the light is beside the word Live and nowhere else").toBe(n.phaseWord === PHASE_WORDS.live ? 1 : 0);
        expect(words).toContain(`${CLUB} · ${COURSE}`);
      });

      it("the totals: Set up, Play, Finish, each the count of its own stops, and the Now's group lit", () => {
        for (const g of GROUPS) {
          const hand = byHand(n, g);
          const lit = n.now !== null && n.stops[n.now].group === g;
          const name = `${GROUP_WORDS[g]} · ${hand.done} of ${hand.required} done${hand.optional > 0 ? ` · ${hand.optional} optional` : ""}${lit ? ` · Now · ${n.stops[n.now!].label}` : ""}`;
          expect(html, `${g}: ${name}`).toContain(`role="group" aria-label="${inAttr(name)}"${lit ? ' aria-current="step" class="now"' : ""}>`);
          expect(html, `${g}: the figure`).toMatch(new RegExp(`${GROUP_WORDS[g]}${lit ? " · now" : ""}</span><span class="big" aria-hidden="true">${hand.done}<small>/${hand.required}</small>`));
        }
        // One lit cell, or none once the event is complete; and it is the event's own count.
        expect(count(html, 'aria-current="step"')).toBe(n.now === null ? 0 : 1);
        if (n.now !== null) expect(byHand(n, n.count.group)).toEqual({ done: n.count.done, required: n.count.required, optional: n.count.optional });
      });

      it("the facts: four cells, this family's own", () => {
        expect(count(html, "<dt ")).toBe(4);
        const labels = [...html.matchAll(/<dt class="c-lab">([^<]+)<\/dt>/g)].map((m) => m[1]);
        const second = c.family === "stroke" ? (["play-over", "results-final", "complete"].includes(c.phase) ? "Cards in" : "First tee") : c.family === "league" ? "This week" : c.family === "knockout" ? "Round now" : "Session now";
        expect(labels[1]).toBe(second);
        expect(labels[0]).toBe(c.family === "stroke" ? "Date" : c.family === "league" ? "Season dates" : "Dates");
        expect(labels.slice(2)).toEqual(c.family === "stroke" ? ["Field", "Par"] : c.family === "league" ? ["Field", "Format"] : c.family === "knockout" ? ["Field", "Play by"] : ["Teams", "Matches"]);
      });

      it("the foot: the lock line word for word, or no foot; never a control, never money, never 'Setup locked'", () => {
        if (n.lockLine === "") expect(html).not.toContain("data-home-foot");
        else expect(words).toContain(n.lockLine);
        expect(n.phase === "setting-up" || n.phase === "ready" ? n.lockLine : "", "a lock line before publishing").toBe("");
        expect(html).not.toMatch(/<button|<a |<input|<select/);
        expect(words).not.toMatch(/Setup locked|[$£€]/);
      });

      it("wears the look once, by the one wrapper, and sends its own sheet", () => {
        expect(count(html, 'data-look="card"')).toBe(1);
        expect(sent(c, n)).toMatch(/^<style>[\s\S]*<\/style><div data-look="card" class="h-room">/);
      });
    });
  }
});

describe("the facts row", () => {
  const medal = (phase: Cell["phase"]) => cellOf("stroke", phase)!;

  it("a medal says its first tee until the golf is done, and then how many cards are in", () => {
    const up = medal("upcoming");
    expect(homeFacts(factsInput(up, nextOf(up)))[1]).toEqual({ label: "First tee", value: "8:00 AM", known: true });
    const over = medal("play-over");
    expect(homeFacts(factsInput(over, nextOf(over), { cards: { inNow: 38, of: 38 } }))[1]).toEqual({ label: "Cards in", value: "38 of 38", known: true });
    // A round not counted in cards keeps the tee time: there is no figure to put in its place.
    expect(homeFacts(factsInput(over, nextOf(over), { cards: null }))[1].label).toBe("First tee");
  });

  it("what is not known is a dash in its own cell, named for a reader, and the cell stays", () => {
    const c = medal("setting-up");
    const n = nextOf(c);
    const facts = homeFacts(factsInput(c, n, { dates: "", firstTee: null, par: null }));
    expect(facts.map((f) => f.known)).toEqual([false, false, true, false]);
    const html = cardOf(renderToStaticMarkup(<HomeCard club={CLUB} name={NAME} next={n} facts={facts} staff />));
    expect(count(html, "<dt ")).toBe(4);
    expect(count(html, '<span class="h-none"><span aria-hidden="true">—</span><span class="sr-only">Not set yet</span></span>')).toBe(3);
  });

  it("a league names its week, a knockout its round, a cup its session and its two teams: the machine's own label", () => {
    for (const family of ["league", "knockout", "teamCup"] as const) {
      const c = cellOf(family, "live")!;
      const n = nextOf(c);
      const on = roundNow(n)!;
      expect(n.stops.filter((s) => s.group === "play")).toContain(on.stop);
      expect(homeFacts(factsInput(c, n))[1].value).toBe(on.stop.label);
    }
    const cup = cellOf("teamCup", "upcoming")!;
    expect(homeFacts(factsInput(cup, nextOf(cup)))[2]).toEqual({ label: "Teams", value: "zz Reds v zz Blues", known: true });
    expect(homeFacts(factsInput(cup, nextOf(cup), { teams: null, matches: null })).slice(2).map((f) => f.known)).toEqual([false, false]);
  });

  it("the kicker is the club, then the course when there is one; the title falls back as the head always has", () => {
    expect(homeKicker(" zz Club ", "")).toBe("zz Club");
    expect(homeKicker("zz Club", "zz Old")).toBe("zz Club · zz Old");
    expect(homeTitle("  ", nextOf(medal("ready")))).toBe(`Untitled tournament · ${PHASE_WORDS.ready}`);
  });
});

describe("the totals' marks", () => {
  it("a job the machine refuses is a warning mark on the Now stop, and on no other", () => {
    const c = cellOf("stroke", "ready")!;
    const n = nextOf(c);
    expect(n.now, "the fixture has no Now stop").not.toBeNull();
    const refused: EventNext = { ...n, job: { ...n.job, enabled: false, refusal: "The tees are not chosen yet." } };
    const marks = (x: EventNext) => homeTotals(x).flatMap((t) => t.ticks.map((k) => k.state));
    expect(marks(n).filter((s) => s === "refused")).toEqual([]);
    expect(marks(refused).filter((s) => s === "refused")).toEqual(["refused"]);
    expect(marks(refused).filter((s) => s === "now")).toEqual([]);
    expect(renderToStaticMarkup(<HomeCard club={CLUB} name={NAME} next={refused} facts={homeFacts(factsInput(c, refused))} staff />)).toContain('<i class="r"></i>');
  });

  it("a stop is a square when it is required and a circle when it is optional, one mark a stop, in the stops' order", () => {
    for (const c of ALL_CELLS) {
      const n = nextOf(c);
      for (const t of homeTotals(n)) {
        const drawn = n.stops.filter((s) => s.group === t.key);
        if (drawn.length <= MOST_TICKS) expect(t.ticks.map((k) => k.required), `${c.family} ${c.phase} ${t.key}`).toEqual(drawn.map((s) => s.required));
        // The filled marks are the count's done, so the marks and the figure cannot disagree.
        if (t.ticks.length > 0) expect(t.ticks.filter((k) => k.required && k.state === "done").length, `${c.family} ${c.phase} ${t.key}`).toBe(byHand(n, t.key).done);
      }
    }
  });

  it("many rounds: past eight stops a cell draws its figure alone, and Play says which round of how many", () => {
    const c = cellOf("league", "live")!;
    const n = nextOf(c);
    const round = n.stops.find((s) => s.group === "play")!;
    const weeks = Array.from({ length: 12 }, (_, i) => ({ ...round, key: `round-zz${i}`, label: `Week ${i + 1}`, roundId: `zz${i}`, state: i < 2 ? ("done" as const) : i === 2 ? ("now" as const) : ("todo" as const) }));
    const stops = [...n.stops.filter((s) => s.group === "setup"), ...weeks, ...n.stops.filter((s) => s.group === "finish")];
    const many: EventNext = { ...n, stops, now: stops.indexOf(weeks[2]) };
    const play = homeTotals(many)[1];
    expect(play.ticks).toEqual([]);
    expect([play.figure, play.of, play.sub, play.now]).toEqual([2, 12, "Week 3 of 12", true]);
    expect(roundNowWords(many)).toBe("Week 3 of 12");
    // One round says its name alone.
    const one = [...n.stops.filter((s) => s.group === "setup"), weeks[2], ...n.stops.filter((s) => s.group === "finish")];
    expect(roundNowWords({ ...n, stops: one, now: one.indexOf(weeks[2]) })).toBe("Week 3");
    // And an event with no round yet says none.
    expect(roundNow({ ...n, stops: n.stops.filter((s) => s.group !== "play"), now: null })).toBeNull();
  });
});

describe("archived, and what is handed in", () => {
  const c = cellOf("stroke", "complete")!;
  const n = nextOf(c);

  it("an archived event's chip says Archived; the title keeps the phase it was in, and no light is drawn", () => {
    const html = draw(c, n, { archived: true });
    expect(html).toMatch(/<span class="h-chip"[^>]*>Archived<\/span>/);
    expect(html).toContain(`${NAME} · ${n.phaseWord}</h1>`);
    const live = cellOf("stroke", "live")!;
    expect(count(draw(live, nextOf(live), { archived: true }), "h-light")).toBe(0);
  });

  it("the season line, More, the job, the Dock and the aside are drawn where the card puts them, once each", () => {
    const html = draw(c, n, { season: "Counts for zz Winter Series.", more: <p data-zz="more" />, dock: <div data-zz="dock" />, aside: <aside data-zz="aside" />, children: <div data-zz="job" /> });
    for (const piece of ["more", "dock", "aside", "job"]) expect(count(html, `data-zz="${piece}"`), piece).toBe(1);
    expect(html).toContain('<p data-counts-for="">Counts for zz Winter Series.</p>');
    // The job is inside the card and over the foot; the Dock is under the card; the aside is beside the two.
    const at = (piece: string) => html.indexOf(piece);
    expect(at('data-zz="job"')).toBeLessThan(at("data-home-foot"));
    expect(at("data-home-foot")).toBeLessThan(at('data-zz="dock"'));
    expect(at('data-zz="dock"')).toBeLessThan(at('data-zz="aside"'));
    expect(html).toContain('class="c-card r-docked"');
  });
});

describe("the lock line is the staff's (M2 of the code read, 28 Dec 2026)", () => {
  const locked = ALL_CELLS.filter((c) => nextOf(c).lockLine !== "");

  it("CONTROL: there are cells with a lock line, a complete one among them, and the staff read it", () => {
    expect(locked.length).toBeGreaterThan(3);
    expect(locked.map((c) => c.phase)).toContain("complete");
    for (const c of locked) expect(count(draw(c), "data-home-lock"), `${c.family} ${c.phase}`).toBe(1);
  });

  it("a member reads no lock line in any state, and where it was the only thing in the foot there is no foot", () => {
    for (const c of locked) {
      const n = nextOf(c);
      const html = draw(c, n, { staff: false });
      expect(html, `${c.family} ${c.phase}`).not.toContain("data-home-lock");
      expect(text(html), `${c.family} ${c.phase}`).not.toContain(n.lockLine);
      expect(html, `${c.family} ${c.phase}`).not.toContain("data-home-foot");
    }
  });

  it("the member still reads the band, the facts and the totals, and a season line handed in keeps its foot", () => {
    const c = cellOf("stroke", "complete")!;
    const n = nextOf(c);
    const html = draw(c, n, { staff: false, season: "Counts for zz Winter Series." });
    expect(count(html, "<h1")).toBe(1);
    expect(count(html, "<dt ")).toBe(4);
    expect(count(html, 'role="group"')).toBe(3);
    expect(html).toContain('<p data-counts-for="">Counts for zz Winter Series.</p>');
    expect(html).not.toContain("data-home-lock");
  });

  it("the page says who reads it: the card has no default to fall back on", () => {
    const page = readSource("src/app/(app)/dashboard/page.tsx");
    expect(page).toContain("staff={isStaff}");
    expect(readSource("src/components/home/HomeCard.tsx")).toMatch(/\n  staff: boolean;\n/);
  });
});

describe("the sentence above the outlined Publish button, beside a wait (ruling 19)", () => {
  const say = (p: Parameters<typeof PublishNow>[0]) => renderToStaticMarkup(<PublishNow {...p} />);
  /** The machine's answer to Publish for a cell, as the shell hands it on. */
  const launchOf = (c: Cell) => {
    const a = c.status.nextAction;
    return a && a.kind === "launch" ? { enabled: a.enabled } : null;
  };

  it("a wait, Publish offered, and it would not be refused: one sentence, word for word, in its own muted line", () => {
    expect(say({ job: { key: "waiting" }, offered: true, launch: { enabled: true } })).toBe(`<p class="h-rather" data-publish-now="">${PUBLISH_NOW}</p>`);
    expect(PUBLISH_NOW).toBe("If you’d rather not wait, you can publish to players now.");
  });

  it("refused, not offered, nobody handed a box, or no wait at all: nothing is drawn", () => {
    expect(say({ job: { key: "waiting" }, offered: true, launch: { enabled: false } })).toBe("");
    expect(say({ job: { key: "waiting" }, offered: false, launch: { enabled: true } })).toBe("");
    expect(say({ job: { key: "waiting" }, offered: true, launch: null })).toBe("");
    expect(say({ job: { key: "setup" }, offered: true, launch: { enabled: true } })).toBe("");
  });

  it("on the machine's own answers: entries open to a day ahead says it; the same with no dates does not; a published event does not", () => {
    const open = cellOf("stroke", "setting-up")!;
    const n = nextOf(open);
    expect(n.job.text, "CONTROL: the heading is the wait's, word for word").toContain("· nothing to do until then");
    expect(say({ job: n.job, offered: n.launchOffered, launch: launchOf(open) })).toContain(PUBLISH_NOW);
    const undated = cellOf("stroke", "setting-up", (f) => ({ ...f, dated: false }))!;
    expect(launchOf(undated), "CONTROL: publishing is refused").toEqual({ enabled: false });
    expect(say({ job: nextOf(undated).job, offered: nextOf(undated).launchOffered, launch: launchOf(undated) })).toBe("");
    const published = cellOf("stroke", "upcoming")!;
    expect(nextOf(published).job.text).toContain("nothing to do until then");
    expect(say({ job: nextOf(published).job, offered: nextOf(published).launchOffered, launch: launchOf(published) })).toBe("");
  });

  it("it asks the rule and holds no words or verdict of its own; its one rule is Home's, under the look, muted", () => {
    const src = readSource("src/components/home/PublishNow.tsx");
    expect(src).toContain("publishNowSays({ job, offered, launch })");
    expect(src).not.toMatch(/rather not|enabled &&|=== "waiting"|use client/);
    expect(HOME_CSS.replace(/\s+/g, " ")).toMatch(/\[data-look="card"\] \.h-rather \{[^}]*color: var\(--color-text-muted\);/);
  });
});

/* ------------------------------------------------------------------ the job, said once (H2, block D) */

describe("Home's job: the one job said once, in the card (K7 piece H2)", () => {
  /** The machine's answer to Publish for a cell, as the page hands it on to an Organizer. */
  const launchOf = (c: Cell) => {
    const a = c.status.nextAction;
    return a && a.kind === "launch" ? { enabled: a.enabled } : null;
  };
  /** What the page hands the block, for an Organizer on Home. */
  const propsOf = (c: Cell, n: EventNext = nextOf(c)) => {
    const launch = n.launchOffered ? launchOf(c) : null;
    return {
      next: n,
      on: nowOn("/dashboard", { now: n.now, job: n.job }, { mayPress: true, archived: null, homeShown: true, publish: launch, shut: [] }),
      staff: true,
      refused: jobRefused(n.job),
      held: false,
      launch,
      alsoWaiting: false,
    };
  };
  const drawJob = (c: Cell, n: EventNext = nextOf(c), over: Partial<Parameters<typeof HomeJob>[0]> = {}) => renderToStaticMarkup(<HomeJob {...propsOf(c, n)} {...over} />);
  /** The same event with the machine's press turned off, the way `event-next.test.ts` does. */
  const offOf = (c: Cell, why: string | null): EventNext | null =>
    c.status.nextAction ? eventNext({ status: { ...c.status, nextAction: { ...c.status.nextAction, enabled: false, disabledBecause: why, wayOut: null } }, facts: c.next, today: TODAY, day }) : null;
  const headingOf = (html: string) => text(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(html)?.[1] ?? "").trim();
  const kickerOf = (html: string) => text(/<p class="h-job-kicker"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").trim();

  it("in every family and phase: one heading, the card's h2, and it is the job's own line; the kicker is the Now's stop", () => {
    let jobs = 0;
    let waits = 0;
    let finished = 0;
    for (const c of ALL_CELLS) {
      const n = nextOf(c);
      if (jobRefused(n.job)) continue;
      const html = drawJob(c, n);
      const at = `${c.family} ${c.phase}`;
      expect(count(html, "<h2"), at).toBe(1);
      expect(html, at).toContain(`<h2 class="h-job-says" id="${HOME_JOB_ID}" tabindex="-1">`);
      expect(html, at).toContain(`aria-labelledby="${HOME_JOB_ID}"`);
      expect(headingOf(html), at).toBe(n.job.text.replace(/\s+/g, " "));
      expect(html, `${at}: a job that is not refused has no refusal line`).not.toContain("data-home-refusal");
      // No press lives in the block: the Dock holds the one filled button.
      expect(html, at).not.toMatch(/<button|<a /);
      // A finished event's quiet line has the wait's key and no stop (`eventNext`, "3. Complete"): it waits for nothing, so it is
      // not "Waiting" (the design's section 6: "Final, complete: no kicker, the finish's line"). It read "Waiting" over "Results final".
      if (n.job.stop < 0) {
        finished++;
        expect(html, `${at}: a finished event has no kicker`).not.toContain("data-home-kicker");
      } else if (n.job.key === "waiting") {
        waits++;
        expect(kickerOf(html), at).toBe(HOME_WAITING);
      } else {
        jobs++;
        expect(kickerOf(html), at).toBe(`${STATE_WORD.now} · ${n.stops[n.job.stop].label}`);
      }
    }
    expect(jobs, "CONTROL: jobs were drawn").toBeGreaterThan(5);
    expect(waits, "CONTROL: waits were drawn").toBeGreaterThan(0);
    expect(finished, "CONTROL: a finished event was drawn").toBeGreaterThan(0);
  });

  it("refused: the kicker says Needs you, the heading names the act, the machine's sentence stands under it whole, and no button is drawn", () => {
    const WHY = "zz the machine says no, and says why.";
    let seen = 0;
    for (const c of ALL_CELLS) {
      const off = offOf(c, WHY);
      if (!off || !jobRefused(off.job) || off.job.key === "waiting" || off.job.stop < 0) continue;
      seen++;
      const html = drawJob(c, off);
      const at = `${c.family} ${c.phase}`;
      expect(html, at).toContain('data-home-refused=""');
      expect(kickerOf(html), at).toBe(`${STATE_WORD.held} · ${off.stops[off.job.stop].label}`);
      expect(headingOf(html), at).toBe((off.job.action ?? off.job.text).replace(/\s+/g, " "));
      // By hand: the machine's sentence; with none, the job's own line once the heading has named the act instead.
      const why = off.job.refusal ?? (off.job.action ? off.job.text : null);
      expect(why, `${at}: CONTROL: the machine's sentence came through`).toBe(WHY);
      expect(text(/<p class="h-job-why"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").trim(), at).toBe(WHY);
      expect(count(html, "data-home-refusal"), at).toBe(1);
      expect(html, `${at}: a refused act draws no button that does nothing`).not.toMatch(/<button|<a |aria-disabled|disabled=/);
      expect(html, `${at}: nothing is offered beside a refusal`).not.toContain("data-publish-now");
    }
    expect(seen, "CONTROL: refused jobs were drawn").toBeGreaterThan(3);
  });

  it("the machine refuses the job's own move: the kicker says Needs you with its icon, and the heading stays the job's line (H4)", () => {
    const over = cellOf("stroke", "play-over")!;
    const n = nextOf(over);
    expect(jobRefused(n.job), "CONTROL: the job itself is not refused").toBe(false);
    const stop = n.stops[n.job.stop].label;
    const now = drawJob(over, n);
    expect(kickerOf(now), "CONTROL: not held").toBe(`${STATE_WORD.now} · ${stop}`);
    expect(now).not.toContain("data-home-held");
    const held = drawJob(over, n, { held: true });
    expect(kickerOf(held)).toBe(`${STATE_WORD.held} · ${stop}`);
    expect(held).toContain('data-home-held=""');
    // The icon stands before the word, never colour alone: with none, the word's own span is the kicker's first child.
    expect(now, "CONTROL: no icon beside Now").toMatch(/data-home-kicker=""><span>[^<]/);
    expect(held).not.toMatch(/data-home-kicker=""><span>[^<]/);
    expect(headingOf(held)).toBe(headingOf(now));
    expect(held, "the card says no refusal of its own: the Dock says the machine's").not.toContain("data-home-refusal");
    // The page asks the one answer the Dock's rule asks.
    expect(readSource("src/app/(app)/dashboard/page.tsx")).toContain("held: finalHeld(next.job, status?.nextAction ?? null, !!status && !!endEarlyOf(status, jobForEndEarly)),");
  });

  it("a wait keeps its line whole, and says ruling 19's sentence only where Publish is offered and would not be refused", () => {
    const open = cellOf("stroke", "setting-up")!;
    const html = drawJob(open);
    expect(headingOf(html)).toBe(nextOf(open).job.text);
    expect(headingOf(html), "CONTROL: a wait").toContain("· nothing to do until then");
    expect(text(html)).toContain(PUBLISH_NOW);
    expect(count(html, "data-publish-now")).toBe(1);
    // An assistant is handed no box, so is told nothing about publishing.
    expect(drawJob(open, nextOf(open), { launch: null })).not.toContain("data-publish-now");
    const published = cellOf("stroke", "upcoming")!;
    expect(drawJob(published)).not.toContain("data-publish-now");
  });

  it("a wait with a line standing under it says the day and not that there is nothing to do; any other job keeps its line (M2)", () => {
    // A published event before its day, entries open to a day ahead, and a team cup whose lineup is named and not yet announced.
    for (const [family, phase] of [["stroke", "upcoming"], ["stroke", "setting-up"], ["teamCup", "upcoming"]] as const) {
      const c = cellOf(family, phase)!;
      const alone = headingOf(drawJob(c));
      expect(alone, "CONTROL: alone it is the whole line").toMatch(/ · nothing to do until then$/);
      const under = headingOf(drawJob(c, nextOf(c), { alsoWaiting: true }));
      expect(`${under} · nothing to do until then`, `${family} ${phase}`).toBe(alone);
      expect(under).toMatch(phase === "upcoming" ? /^(Round|Session) 1 tees off / : /^Entries close /);
    }
    let kept = 0;
    for (const c of ALL_CELLS.filter((x) => !nextOf(x).job.text.includes("nothing to do"))) {
      kept += 1;
      expect(headingOf(drawJob(c, nextOf(c), { alsoWaiting: true })), `${c.family} ${c.phase}`).toBe(headingOf(drawJob(c)));
    }
    expect(kept, "CONTROL: other jobs were drawn").toBeGreaterThan(5);
    // The page tells it whether a line stands there, from the block it draws.
    expect(readSource("src/app/(app)/dashboard/page.tsx")).toContain("alsoWaiting={homeAlsoSays !== null}");
  });

  it("a member has no job block; an archived event says the archive's sentence in place of any offer", () => {
    const open = cellOf("stroke", "setting-up")!;
    expect(drawJob(open, nextOf(open), { staff: false })).toBe("");
    const html = drawJob(open, nextOf(open), { archived: ARCHIVED_SAYS });
    expect(text(html)).toContain(ARCHIVED_SAYS);
    expect(count(html, "data-home-archived")).toBe(1);
    expect(html).not.toContain("data-publish-now");
    expect(drawJob(open)).not.toContain("data-home-archived");
  });

  it("it works nothing out: no words of its own but the one, no verdict, no script; the page mounts it once, under the switch", () => {
    const src = readSource("src/components/home/HomeJob.tsx");
    expect(src).not.toMatch(/use client|\.enabled|eventNext\(|nowOn\(|jobRefused\(|nothing to do/);
    expect(src.match(/"[A-Z][a-z]+[^"]*"/g) ?? [], "the only words typed here").toEqual([`"${HOME_WAITING}"`]);
    const page = readSource("src/app/(app)/dashboard/page.tsx");
    expect(count(page, "<HomeJob")).toBe(1);
    expect(page).toContain("if (!homeCard || !next) return null;");
    // A member is handed null, never false: the card draws a body for anything that is not null (review 3, L1).
    expect(page.replace(/\s+/g, " ")).toContain("{homeJob && isStaff ? ( <> <HomeJob ");
    expect(page.replace(/\s+/g, " ")).toMatch(/<\/> \) : null\} <\/HomeCard>/);
    expect(page).toContain("refused: jobRefused(next.job),");
    expect(page).toContain('on: nowOn("/dashboard", { now: next.now, job: next.job }, {');
    // The archive's fallback sentence is typed once, and the frame and Home both ask it.
    expect(page).toContain("ARCHIVED_SAYS");
    expect(readSource("src/app/(app)/layout.tsx")).not.toContain("archived and read-only");
    expect(page).not.toContain("archived and read-only");
  });

  it("its rules are the card's: under the look, tokens only, sized by the room and never by the screen", () => {
    const css = HOME_CSS.replace(/\s+/g, " ");
    expect(css).toMatch(/\[data-look="card"\] \.h-job-says \{/);
    // Both states that read "Needs you": the job refused, and the machine holding its move.
    expect(css).toMatch(/\[data-look="card"\] \.h-job\[data-home-refused\] \.h-job-kicker, \[data-look="card"\] \.h-job\[data-home-held\] \.h-job-kicker \{[^}]*var\(--color-/);
    expect(css).toMatch(/\[data-look="card"\] \.h-job-why \{[^}]*max-width: 60ch/);
  });
});

/* ------------------------------------------------------------------ what the layout hands Home's Dock */

describe("the Publish box's facts reach Home's Dock from the layout, only where the new Home is shown", () => {
  it("the layout mounts the provider under the one switch, and otherwise draws the page as it did", () => {
    const layout = readSource("src/app/(app)/layout.tsx").replace(/\s+/g, " ");
    expect(layout).toContain('{merges.has("home") ? <NowFactsProvider publish={press.publish} previewMode={previewMode}>{children}</NowFactsProvider> : children}');
    expect(layout.match(/<NowFactsProvider/g)).toHaveLength(1);
  });

  it("the provider is a leaf: React and types, and no element of its own", () => {
    const src = readSource("src/components/next/now-facts.tsx");
    expect([...src.matchAll(/^\s*import\s+(?!type\s)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1])).toEqual(["react"]);
    expect(src).not.toMatch(/<(div|span|section)\b/);
  });
});

/* ------------------------------------------------------------------ off means off */

const PAGE = "src/app/(app)/dashboard/page.tsx";
const CARD = "src/components/home/HomeCard.tsx";
const SHIM = "src/components/home/HomeDockLazy.tsx";

const SRC: Tree = (() => {
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
      const at = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== "__tests__") walk(at);
      } else if (/\.tsx?$/.test(e.name)) files.set(at, readSource(at));
    }
  };
  walk("src");
  return files;
})();

/** What a page is SENT at once: every sheet, and every file that runs in the browser, that its own imports lead to. */
function sentWith(tree: Tree, entry: string): Set<string> {
  const seen = new Set([entry]);
  for (const file of seen) {
    for (const spec of broughtBy(tree.get(file) ?? "")) {
      const to = fileOf(file, spec, tree);
      if (to !== null) seen.add(to);
    }
  }
  return new Set([...seen].filter((f) => /\.css$/.test(f) || /^\s*["']use client["']/.test(tree.get(f) ?? "")));
}

const HOME_IMPORTS = [
  'import { HomeCard } from "@/components/home/HomeCard";',
  // The job (piece H2) is the card's body: words drawn on the server, no script, no sheet.
  'import { HomeJob } from "@/components/home/HomeJob";',
  // The Dock (H2 step 5) is taken from its shim: the few lines today's Home is sent, and nothing of the Dock itself.
  'import { HomeDock, HomeMore } from "@/components/home/HomeDockLazy";',
  // What else waits (piece H4): ruled rows drawn on the server, links only.
  'import { HomeAlso } from "@/components/home/HomeAlso";',
  // The aside (piece H6) comes with the card and is held to the same: no script, no sheet.
  'import { HOME_ASIDE_WORDS, HomeAside } from "@/components/home/HomeAside";',
  'import { homeFacts, homeKicker } from "@/lib/domain/home-card";',
];

/** The same tree with one file's text changed. */
const withFile = (tree: Tree, file: string, source: string): Tree => new Map<string, string>([...tree, [file, source] as [string, string]]);

/** The page as it was before Home's card: the same source without the two lines that bring it. */
function without(tree: Tree): Tree {
  let page = tree.get(PAGE) ?? "";
  for (const line of HOME_IMPORTS) {
    expect(page, `the page no longer has: ${line}`).toContain(line);
    page = page.replace(line, "");
  }
  return withFile(tree, PAGE, page);
}

/** What the card adds to what today's Home is sent. Empty is right. */
const added = (tree: Tree): string[] => {
  const before = sentWith(without(tree), PAGE);
  return [...sentWith(tree, PAGE)].filter((f) => !before.has(f)).sort();
};

describe("off means off: `home` is building, and today's Home is sent nothing new", () => {
  it("`home` is not among the rooms shown: not to anybody in production, and not without the build preview anywhere", () => {
    expect(CONSOLE_SCREENS.home).toBe("building");
    expect(mergesShown("", { owner: true }, undefined).has("home")).toBe(false);
    expect(mergesShown("stepper=1", { owner: true }, "preview").has("home")).toBe(false);
    expect(mergesShown("stepper=1&build=1", { owner: true }, "production").has("home")).toBe(false);
    // CONTROL: the question can be answered yes, by the engineer's preview outside production.
    expect(mergesShown("stepper=1&build=1", { owner: false }, "preview").has("home")).toBe(true);
  });

  const page = SRC.get(PAGE) ?? "";

  it("the page draws the card once, and only from what `shown.has(\"home\")` let through; otherwise the head is today's", () => {
    expect(count(page, "<HomeCard")).toBe(1);
    expect(page).toContain('if (!shown.has("home") || !next || !homeFamily) return null;');
    expect(page.replace(/\s+/g, " ")).toMatch(/\{homeCard && next && \( <div[^>]*> <HomeCard /);
    expect(page).toContain('{!homeCard && <h1 className="page-title">');
    // The season line is the card's foot's while the card is drawn, and the page's own otherwise: said once.
    expect(page.replace(/\s+/g, " ")).toContain('{home?.mayAct && home.season && !homeCard && ( <p className="text-muted" data-counts-for=""');
  });

  it("the card brings today's Home no script and no sheet: it is drawn on the server and sends its rules itself", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(SRC.size, "CONTROL: the walk is the whole of src").toBeGreaterThan(900);
    expect(sentWith(SRC, PAGE).size, "CONTROL: today's Home is sent sheets and scripts").toBeGreaterThan(10);
    expect(sentWith(SRC, PAGE), "CONTROL: the card's two sheets come with the page already").toContain("src/components/room/room.css");
    // THE GUARANTEE: today's Home is sent no part of the new one. The one file it gains is the Dock's shim, which names the late
    // part and is no part of it; the Dock, the room kit it stands in and the box's press are fetched only where the Dock is drawn.
    expect(added(SRC)).toEqual([SHIM]);
    const sent = sentWith(SRC, PAGE);
    for (const late of ["src/components/home/HomeDock.tsx", "src/components/home/HomeMore.tsx", "src/components/room/Dock.tsx", "src/components/room/RoomCard.tsx", "src/components/next/NowPress.tsx"]) expect(sent, late).not.toContain(late);
    expect((SRC.get(SHIM) ?? "").split("\n").length, "the shim is a few lines").toBeLessThan(20);
    expect(readdirSync(join(process.cwd(), "src/components/home")).filter((f) => /\.css$/.test(f)), "a sheet file in the folder is one a page imports").toEqual([]);
  });

  it("CONTROL: a card that ran in the browser, or imported a sheet, is named", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const card = SRC.get(CARD) ?? "";
    expect(card).not.toBe("");
    expect(added(withFile(SRC, CARD, `"use client";\n${card}`))).toEqual([CARD, SHIM].sort());
    expect(added(withFile(SRC, CARD, `import "./home.css";\n${card}`))).toEqual([SHIM, "src/components/home/home.css"].sort());
    // ...and a shim that imported the Dock outright would send it, and the room kit with it.
    const outright = added(withFile(SRC, SHIM, `"use client";\nimport { HomeDock as Part } from "./HomeDock";\nexport const HomeDock = Part;`));
    expect(outright).toEqual(expect.arrayContaining(["src/components/home/HomeDock.tsx", "src/components/room/Dock.tsx", "src/components/room/RoomCard.tsx"]));
  });
});
