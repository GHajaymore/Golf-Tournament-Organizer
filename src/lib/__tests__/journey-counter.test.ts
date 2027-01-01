import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { journey, projectTag, ceilingBreaches, type JourneyFigures } from "../../../e2e/journey";
import { JOURNEY_BUDGETS, newRoomsCeiling, type Counted } from "../../../e2e/journey-budgets";

/**
 * THE JOURNEY COUNTER (e2e/journey.ts) COUNTS WHAT IT SAYS IT COUNTS, AND THE RATCHET HOLDS BOTH WAYS.
 *
 * The secretary's and the player's journeys are measured by it in a browser, on CI only (no browser on
 * the desktop that wrote it), and their ceilings (e2e/journey-budgets.ts) fail CI when a journey grows
 * AND when it shrinks without its ceiling coming down. So the counting is held here, on a page made of
 * the few calls it makes: a screen is a distinct PATH of the main frame (a client-side route change
 * counts, a query, a hash or a frame inside the page does not), a return is a screen come back to, a
 * press is a press, a box is a box, a character is a character, the test's own waits are off the clock,
 * the printed line is one JSON object a machine can read — and never carries what was typed.
 */

type Listener = (frame: unknown) => void;

function fakePage(onSettle: () => void = () => {}) {
  let current = "about:blank";
  const main = { url: () => current };
  const listeners: Listener[] = [];
  const page = {
    on: (_event: string, l: Listener) => listeners.push(l),
    mainFrame: () => main,
    url: () => current,
    waitForTimeout: async () => {},
    waitForLoadState: async () => onSettle(),
  };
  /** The main frame arrives at a URL — or, with `inner`, a frame inside the page does. */
  const go = (url: string, inner = false) => {
    if (!inner) current = url;
    const frame = inner ? { url: () => url } : main;
    for (const l of listeners) l(frame);
  };
  const control = (placeholder: string | null = null) => ({
    scrollIntoViewIfNeeded: async () => {},
    click: vi.fn(async () => {}),
    press: vi.fn(async () => {}),
    pressSequentially: vi.fn(async () => {}),
    selectOption: vi.fn(async () => {}),
    getAttribute: async (name: string) => (name === "placeholder" ? placeholder : null),
  });
  return { page, go, control };
}

const info = (project = "phone") => ({ project: { name: project }, annotations: [] as { type: string; description?: string }[], attach: vi.fn(async () => {}) });
/** The step lines without their times, which the clock decides. */
const untimed = (lines: string[]) => lines.filter((l) => l.startsWith("JOURNEY-STEP ")).map((l) => l.replace(/ at \d+\.\d s · /, " "));

const figures = (over: Partial<JourneyFigures>): JourneyFigures => ({
  name: "player-member",
  project: "phone",
  screens: 3,
  visits: 3,
  returns: 0,
  presses: 3,
  boxes: 0,
  chars: 0,
  seconds: 12,
  route: ["/me", "/me/card", "/me/board"],
  ...over,
});

afterEach(() => vi.restoreAllMocks());

describe("the journey counter", () => {
  it("counts screens, visits and returns by path, presses, boxes and characters — and prints one JSON line", async () => {
    const { page, go, control } = fakePage();
    const walk = journey(page as never, "player-member");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    walk.start();
    go("http://x.test/me");
    go("http://x.test/me?bust=1"); // the same screen: a query is not a new one
    await walk.press(control() as never, "“Start my card” on Today");
    go("http://x.test/me/card#hole-1"); // a client-side route change, its hash dropped
    go("http://x.test/frame-only", true); // a frame inside the page: not a screen
    await walk.press(control() as never, "“Par” for hole 1");
    await walk.type(control() as never, "zz-secret@example.invalid", "the email box");
    await walk.key(control() as never, "Enter", "Enter");
    await walk.pick(control() as never, async () => {}, "the first day");
    await walk.choose(control() as never, "Stroke Play", "the round's format");
    go("http://x.test/me/board");
    go("http://x.test/me"); // back to Today: a RETURN, not a new screen
    walk.stop();
    const f = await walk.report(info() as never);
    const lines = log.mock.calls.map((c) => String(c[0]));

    expect(f).toMatchObject({ name: "player-member", project: "phone", screens: 3, visits: 4, returns: 1, presses: 4, boxes: 2, chars: 25 });
    expect(f.route).toEqual(["/me", "/me/card", "/me/board", "/me"]);

    const json = lines.filter((l) => l.startsWith("JOURNEY {"));
    expect(json, "one JOURNEY line, no more").toHaveLength(1);
    const parsed = JSON.parse(json[0].slice("JOURNEY ".length));
    expect(Object.keys(parsed).sort()).toEqual(["boxes", "ceiling", "chars", "name", "presses", "project", "returns", "route", "screens", "seconds", "target", "visits"]);
    expect(parsed.returns).toBe(1);
    // The ceiling and the target ride beside the figures.
    expect(parsed.ceiling).toEqual(JOURNEY_BUDGETS["player-member"].ceiling);
    expect(parsed.target).toEqual(JOURNEY_BUDGETS["player-member"].target);

    const steps = untimed(lines);
    expect(steps).toHaveLength(6);
    expect(steps[0]).toBe("JOURNEY-STEP player-member 1. /me — pressed “Start my card” on Today");
    expect(steps[2]).toBe("JOURNEY-STEP player-member 3. /me/card — typed 25 characters into the email box");
    expect(steps[4]).toBe("JOURNEY-STEP player-member 5. /me/card — picked the first day");
    expect(steps[5]).toBe("JOURNEY-STEP player-member 6. /me/card — chose “Stroke Play” for the round's format");
    // Every step says when it happened, so a seconds breach shows where the time went.
    for (const l of lines.filter((x) => x.startsWith("JOURNEY-STEP "))) expect(l).toMatch(/ at \d+\.\d s · /);
    // This walk is over its ceiling (a return, one press more, two boxes): the report says so.
    expect(lines.filter((l) => l.startsWith("JOURNEY-BREACH ")).length).toBeGreaterThan(0);
    // What was typed (an address, a password) never reaches the output.
    expect(lines.join("\n")).not.toContain("zz-secret");
  });

  it("the page a walk begins on, saying its own address again as it wakes, is not a visit: before the count starts or after", async () => {
    const walked = async (wakes: "never" | "before start" | "after start") => {
      const { page, go, control } = fakePage();
      go("http://x.test/dashboard?bust=1");
      const walk = journey(page as never, "secretary-run-day");
      if (wakes === "before start") go("http://x.test/dashboard?bust=1");
      walk.start();
      if (wakes === "after start") go("http://x.test/dashboard?bust=1");
      await walk.press(control() as never, "“Open score entry”");
      go("http://x.test/entry");
      await walk.press(control() as never, "“Home” in the menu");
      go("http://x.test/dashboard");
      return walk.figures("phone");
    };
    for (const wakes of ["never", "before start", "after start"] as const) {
      expect(await walked(wakes), `the page woke: ${wakes}`).toMatchObject({ route: ["/entry", "/dashboard"], screens: 2, visits: 2, returns: 0 });
    }
  });

  it("a page the person is sent to, or sent back to, is still a visit when the walk began on a page already open", async () => {
    const { page, go, control } = fakePage();
    go("http://x.test/dashboard");
    const walk = journey(page as never, "secretary-run-day");
    walk.start();
    go("http://x.test/choose"); // sent on before any press
    go("http://x.test/dashboard"); // and back
    await walk.press(control() as never, "“Open score entry”");
    go("http://x.test/entry");
    go("http://x.test/dashboard"); // an extra visit after a press
    go("http://x.test/entry");
    expect(walk.route).toEqual(["/choose", "/dashboard", "/entry", "/dashboard", "/entry"]);
  });

  /* QA's conditions on the rule above (29 Dec 2026), a row for each. */
  type Walk = ReturnType<typeof journey>;
  type Control = ReturnType<ReturnType<typeof fakePage>["control"]>;
  const ACTS: Array<[string, (walk: Walk, control: Control) => unknown]> = [
    ["a press", (w, c) => w.press(c as never, "a control")],
    ["a key", (w, c) => w.key(c as never, "Enter", "Enter")],
    ["typing", (w, c) => w.type(c as never, "zz", "a box")],
    ["a pick", (w, c) => w.pick(c as never, async () => {}, "a date")],
    ["a choice", (w, c) => w.choose(c as never, "Stroke Play", "a list")],
    ["a note", (w) => w.note("reads the screen")],
  ];
  it.each(ACTS)("condition 1: the first act ends it, and %s is one: the page's own address after it is a visit", async (_act, act) => {
    const { page, go, control } = fakePage();
    go("http://x.test/dashboard");
    const walk = journey(page as never, "secretary-run-day");
    walk.start();
    go("http://x.test/dashboard");
    expect(walk.route, "the page waking is counted").toEqual([]);
    await act(walk, control());
    go("http://x.test/dashboard");
    expect(walk.route).toEqual(["/dashboard"]);
  });

  it("condition 2: before the first act a different page is a visit, and so is coming back from it", () => {
    const { page, go } = fakePage();
    go("http://x.test/dashboard");
    const walk = journey(page as never, "secretary-run-day");
    walk.start();
    go("http://x.test/dashboard");
    go("http://x.test/choose");
    expect(walk.route).toEqual(["/choose"]);
    go("http://x.test/dashboard");
    expect(walk.figures("phone")).toMatchObject({ route: ["/choose", "/dashboard"], screens: 2, visits: 2, returns: 0 });
  });

  it("condition 3: a counter attached before the first page opens counts that page, once, before any act", () => {
    const { page, go } = fakePage();
    const walk = journey(page as never, "player-member");
    walk.start();
    go("http://x.test/me?bust=1");
    go("http://x.test/me?bust=1"); // and as it wakes
    expect(walk.route).toEqual(["/me"]);
  });

  it("a box typed into with no name given is named by its placeholder, never by what was typed", async () => {
    const { page, go, control } = fakePage();
    const walk = journey(page as never, "secretary-first-event");
    go("http://x.test/");
    await walk.type(control("Full name") as never, "Rowan Fairlie");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const f = await walk.report(info("desktop") as never);
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(f.chars).toBe(13);
    expect(f.boxes).toBe(1);
    expect(untimed(lines)).toContain("JOURNEY-STEP secretary-first-event 1. / — typed 13 characters into the box marked “Full name”");
    expect(lines.join("\n")).not.toContain("Rowan");
  });

  it("the test's own waits are off the clock: a settle that takes 40 s adds nothing to the seconds", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const { page, control } = fakePage(() => {
      now += 40_000; // the network never went quiet: a polling page
    });
    const walk = journey(page as never, "player-member");
    walk.start();
    now += 5_000;
    await walk.press(control() as never, "a control");
    await walk.settle();
    now += 7_000;
    walk.stop();
    expect(walk.figures("phone").seconds, "a test-only wait was put on the clock").toBe(12);
  });

  it("CONTROL: a walk with nothing in it counts nothing", async () => {
    const { page } = fakePage();
    const walk = journey(page as never, "empty");
    walk.start();
    walk.stop();
    expect(walk.figures("phone")).toEqual({ name: "empty", project: "phone", screens: 0, visits: 0, returns: 0, presses: 0, boxes: 0, chars: 0, seconds: 0, route: [] });
  });

  it("a project's tag is one length whatever the project is called, so typed text is too", () => {
    const tags = ["phone", "small-phone", "desktop", "iphone", "firefox-desktop"].map(projectTag);
    expect(new Set(tags.map((t) => t.length))).toEqual(new Set([5]));
    expect(new Set(tags).size, "two projects share a tag, and would share a fixture").toBe(tags.length);
  });
});

describe("the ratchet fails both ways", () => {
  it("GROWTH fails: a count over its ceiling names the journey, the figure, the ceiling, the file and what to do", () => {
    const over = ceilingBreaches(figures({ presses: 4 }));
    expect(over).toHaveLength(1);
    expect(over[0]).toContain("player-member (phone): presses is 4, over its ceiling of 3 in e2e/journey-budgets.ts.");
    expect(over[0]).toContain("take it out");
    expect(over[0]).toContain("remove another of the same kind elsewhere in this journey");
    expect(over[0]).toContain("a trade across figures does not");
    expect(over[0]).toContain("raised only with a named ruling");
    expect(over[0]).not.toContain("lower nothing");
  });

  it("SLACK fails: a count under its ceiling says to lower the ceiling in the same pull request", () => {
    const under = ceilingBreaches(figures({ presses: 2 }));
    expect(under).toEqual([
      "player-member (phone): presses is 2, under its ceiling of 3 in e2e/journey-budgets.ts. This change shortened the journey: lower the ceiling to 2 in the same pull request, so the step cannot come back unseen.",
    ]);
  });

  it("exactly at its ceilings, a journey passes; a trade within one figure is still exactly at it", () => {
    expect(ceilingBreaches(figures({}))).toEqual([]);
  });

  it("a trade across figures fails: one screen more for one press fewer is a breach both ways", () => {
    const traded = ceilingBreaches(figures({ screens: 4, visits: 4, presses: 2 }));
    expect(traded.filter((m) => m.includes("over its ceiling"))).toHaveLength(2);
    expect(traded.filter((m) => m.includes("under its ceiling"))).toHaveLength(1);
  });

  it("seconds fail only over, and the advice is the app's speed, not a step", () => {
    const j1 = { name: "secretary-first-event", presses: 6, screens: 3, visits: 3, returns: 0, boxes: 6, chars: 148 };
    expect(ceilingBreaches(figures({ ...j1, seconds: 60 })), "fast is never a breach").toEqual([]);
    const slow = ceilingBreaches(figures({ ...j1, seconds: 121 }));
    expect(slow).toHaveLength(1);
    expect(slow[0]).toContain("seconds is 121, over its ceiling of 120 in e2e/journey-budgets.ts. The counted steps did not grow");
    expect(slow[0]).toContain("Read the times on the JOURNEY-STEP lines");
    expect(slow[0]).not.toContain("take it out");
  });

  it("a journey with no ceiling fails: nothing is walked unheld", () => {
    expect(ceilingBreaches(figures({ name: "a-journey-nobody-measured" }))).toEqual([
      "a-journey-nobody-measured (phone): no ceiling in e2e/journey-budgets.ts. Write this run's figures there as the journey's ceiling.",
    ]);
  });

  it("J8 secretary-run-day is held per project at its measured figures: one press more or fewer fails, small-phone is unmeasured", () => {
    const j8 = { name: "secretary-run-day", screens: 2, visits: 2, returns: 0, boxes: 0, chars: 0, seconds: 40, route: ["/entry", "/dashboard"] };
    expect(ceilingBreaches(figures({ ...j8, project: "desktop", presses: 12 })), "desktop as measured").toEqual([]);
    expect(ceilingBreaches(figures({ ...j8, project: "phone", presses: 13 })), "phone as measured").toEqual([]);
    const over = ceilingBreaches(figures({ ...j8, project: "desktop", presses: 13 }));
    expect(over.join("\n")).toContain("secretary-run-day (desktop): presses is 13, over its ceiling of 12");
    // The two "Approve anyway" presses go in a later PR; until it lowers the ceiling, running 2 under is a breach too.
    expect(ceilingBreaches(figures({ ...j8, project: "desktop", presses: 10 })).join("\n")).toContain("presses is 10");
    expect(ceilingBreaches(figures({ ...j8, project: "small-phone", presses: 13 })), "small-phone as measured").toEqual([]);
    expect(ceilingBreaches(figures({ ...j8, project: "small-phone", presses: 14 })).join("\n")).toContain("presses is 14, over its ceiling of 13");
  });

  it("J9 secretary-finish is held in every project at its measured figures, its one return included", () => {
    // Measured again on #1728 (CI run 48682880814): Award prizes opens /prizes itself, so /money left the route and the ceiling came down.
    const j9 = { name: "secretary-finish", screens: 2, visits: 3, returns: 1, presses: 5, boxes: 0, chars: 0, seconds: 18, route: ["/dashboard", "/prizes", "/dashboard"] };
    for (const project of ["desktop", "phone", "small-phone"]) {
      expect(ceilingBreaches(figures({ ...j9, project })), `${project} as measured`).toEqual([]);
      expect(ceilingBreaches(figures({ ...j9, project, presses: 6 })).join("\n")).toContain("presses is 6, over its ceiling of 5");
      expect(ceilingBreaches(figures({ ...j9, project, returns: 2, visits: 4 })).join("\n")).toContain("returns is 2, over its ceiling of 1");
      expect(ceilingBreaches(figures({ ...j9, project, screens: 3, visits: 4 })).join("\n"), "/money back in the route").toContain("screens is 3, over its ceiling of 2");
      expect(ceilingBreaches(figures({ ...j9, project, returns: 0, visits: 2, screens: 2 })).join("\n"), "removing the return must lower the ceiling").toContain("returns is 0");
    }
  });

  it("every journey a spec walks has a budget, and every budget is walked by a spec", () => {
    const dir = join(process.cwd(), "e2e");
    const walked = new Set<string>();
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".spec.ts"))) {
      for (const m of readFileSync(join(dir, f), "utf8").matchAll(/journey\(\s*page\s*,\s*"([^"]+)"\s*\)/g)) walked.add(m[1]);
    }
    expect(walked.size, "CONTROL: no journey found in e2e/").toBeGreaterThanOrEqual(7);
    expect([...walked].sort()).toEqual(Object.keys(JOURNEY_BUDGETS).sort());
  });

  it("every ceiling holds every count: none is missing, so none can grow unseen", () => {
    const counts: Counted[] = ["screens", "visits", "returns", "presses", "boxes", "chars"];
    for (const [name, b] of Object.entries(JOURNEY_BUDGETS)) {
      expect(b.ceiling, `${name} has no ceiling`).toBeTruthy();
      for (const k of counts) expect(b.ceiling[k], `${name}'s ceiling has no ${k}`).toEqual(expect.any(Number));
    }
  });

  it("the new rooms are held to every count too, and never to one above the old rooms': 6 presses for J1, 15 for J2 and one screen fewer", () => {
    for (const [name, b] of Object.entries(JOURNEY_BUDGETS)) {
      const held = newRoomsCeiling(name)!;
      for (const k of Object.keys(b.ceiling) as Counted[]) expect(held[k], `${name}: ${k} on the new rooms`).toBeLessThanOrEqual(b.ceiling[k]!);
      expect(Object.keys(held).sort(), `${name}: a count is not held on the new rooms`).toEqual(Object.keys(b.ceiling).sort());
    }
    expect(newRoomsCeiling("secretary-first-event")).toMatchObject({ presses: 6, screens: 3 });
    expect(newRoomsCeiling("secretary-playable-event")).toMatchObject({ presses: 15, screens: JOURNEY_BUDGETS["secretary-playable-event"].ceiling.screens! - 1 });
    expect(newRoomsCeiling("nobody walks this")).toBeUndefined();
  });

  it("no count's target is above its ceiling: a target is where a journey is going, never where it has been", () => {
    for (const [name, b] of Object.entries(JOURNEY_BUDGETS)) {
      // A seconds target may be a promise above the ceiling (J2's ten minutes).
      for (const k of (Object.keys(b.target) as Counted[]).filter((x) => x !== "seconds")) {
        expect(b.target[k]!, `${name}: target ${k} above its ceiling`).toBeLessThanOrEqual(b.ceiling[k]!);
      }
    }
  });
});
