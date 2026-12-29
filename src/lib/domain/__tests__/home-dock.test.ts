import { describe, expect, it } from "vitest";
import { eventNext, type EventNext, type NextJob } from "../event-next";
import { finalHeld, homeDock, homeDockAt, homeMore, type HomeDock } from "../home-dock";
import { LAUNCH_WORDS } from "../launch-words";
import { pressOf } from "../next-press";
import { jobRefused, nowOn, publishHandedTo, wayOutOn } from "../now-press";
import type { NextAction } from "../tournament-status";
import { ALL_CELLS, NOT_CLOSED, READY_LATER_ROUND_UNDATED, READY_NO_TEE_TIMES, TODAY, day, readyNoTees, type Cell } from "./event-next-fixtures";

/**
 * HOME'S DOCK DRAWS ONE FILLED PRESS, AND IT IS THE STATUS CARD'S OWN (K7, H2 steps 5 and 7; the design of 28 Dec 2026, section 6).
 *
 * The expectations are worked by another route than the rule's: from `pressOf` over every family and phase (U1), and from jobs
 * written by hand, one for each row of the design's table (U2, U3).
 */
const WORDS = { publish: LAUNCH_WORDS.act, organizer: "organizer" };
const CELLS: Cell[] = [...ALL_CELLS, ...NOT_CLOSED, ...READY_LATER_ROUND_UNDATED, READY_NO_TEE_TIMES, readyNoTees()];
const nextOf = (c: Cell): EventNext => eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;
const offOf = (c: Cell, why: string | null, wayOut: NextAction["wayOut"] = null): EventNext | null =>
  c.status.nextAction ? eventNext({ status: { ...c.status, nextAction: { ...c.status.nextAction, enabled: false, disabledBecause: why, wayOut } }, facts: c.next, today: TODAY, day }) : null;

/** The Dock for an Organizer on Home, with the frame's own answer to "is Publish offered". */
const organizers = (n: EventNext, machine: NextAction | null, over: Partial<Parameters<typeof homeDock>[0]> = {}): HomeDock | null => {
  const publish = n.launchOffered && machine?.kind === "launch" ? { enabled: machine.enabled } : null;
  const on = nowOn("/dashboard", { now: n.now, job: n.job }, { mayPress: true, archived: null, homeShown: true, publish, shut: [] });
  return homeDock({ job: n.job, machine, endEarly: false, on, archived: null, staff: true, organizer: true, shut: [], createDrawn: false, resumeDrawn: false, words: WORDS, ...over });
};

describe("in every family and phase (U1)", () => {
  it("the Dock's filled press is the status card's own: the same words and address for a link, the button for an enabled Complete", () => {
    let links = 0;
    let finals = 0;
    // Each cell as it is, and with the machine's press turned ON (a completion the fixture's machine refuses is still to be seen willing).
    const willing = (c: Cell) => (c.status.nextAction ? { ...c.status.nextAction, enabled: true, disabledBecause: null, wayOut: null } : null);
    const both = CELLS.flatMap((c) => {
      const on = willing(c);
      const asIs = { c, n: nextOf(c), machine: c.status.nextAction };
      return on ? [asIs, { c, n: eventNext({ status: { ...c.status, nextAction: on }, facts: c.next, today: TODAY, day })!, machine: on }] : [asIs];
    });
    for (const { c, n, machine: act } of both) {
      const at = `${c.family} ${c.phase} ${c.moment ?? ""}`;
      const d = organizers(n, act);
      if (jobRefused(n.job) || n.job.key === "waiting" || n.job.stop < 0) continue;
      const p = pressOf(n.job, act, false, false);
      if (p.kind === "link") {
        links++;
        expect(d?.filled, at).toMatchObject({ kind: "link", says: p.label, href: p.href });
      }
      if (p.kind === "move" && p.act === "final" && p.action.enabled) {
        finals++;
        expect(d?.filled, at).toEqual({ kind: "final", says: p.action.label });
      }
    }
    expect(links, "CONTROL: links were compared").toBeGreaterThan(5);
    expect(finals, "CONTROL: a completion was compared").toBeGreaterThan(0);
  });

  it("a refused job never hands back its act: the filled press is the machine's way out, or there is none", () => {
    let seen = 0;
    let out = 0;
    for (const c of CELLS) {
      for (const n of [nextOf(c), offOf(c, "zz the machine says no."), offOf(c, null), offOf(c, "zz the machine says no.", { says: "Open zz the room", href: "/zz-room" })]) {
        if (!n || !jobRefused(n.job)) continue;
        seen++;
        const d = organizers(n, c.status.nextAction);
        const at = `${c.family} ${c.phase}`;
        // A way out is due: a Dock that is missing, or that has nothing filled, is a fault here and never a pass.
        const { wayOut } = n.job;
        if (wayOut) {
          out++;
          expect(d?.filled, at).toEqual({ kind: "link", says: wayOut.says, href: wayOut.href, own: false });
        } else expect(d?.filled ?? null, at).toBeNull();
      }
    }
    expect(seen, "CONTROL: refused jobs were asked").toBeGreaterThan(3);
    expect(out, "CONTROL: some of them with a way out").toBeGreaterThan(3);
  });

  it("an archived event, and a member, have no Dock in any cell", () => {
    for (const c of CELLS) {
      const n = nextOf(c);
      expect(organizers(n, c.status.nextAction, { archived: "zz archived." })).toBeNull();
      expect(organizers(n, c.status.nextAction, { staff: false, organizer: false })).toBeNull();
    }
  });
});

/* ------------------------------------------------------------------ the design's rows, by hand */

const job = (over: Partial<NextJob>): NextJob => ({
  key: "setup",
  text: "zz the job's line",
  action: "Open Event details",
  door: { kind: "go", href: "/event" },
  enabled: true,
  refusal: null,
  wayOut: null,
  quiet: false,
  roundId: null,
  interrupt: false,
  stop: 0,
  ...over,
});
const machine = (over: Partial<NextAction>): NextAction => ({ kind: "launch", label: LAUNCH_WORDS.act, href: "/dashboard", roundId: null, enabled: true, disabledBecause: null, wayOut: null, asks: null, ...over });
const dock = (over: Partial<Parameters<typeof homeDock>[0]>): HomeDock | null =>
  homeDock({ job: job({}), machine: null, endEarly: false, on: { offer: false }, archived: null, staff: true, organizer: true, shut: [], createDrawn: false, resumeDrawn: false, words: WORDS, ...over });
const PUBLISH = { kind: "publish", says: LAUNCH_WORDS.act };

describe("the rows of the design's table (U2)", () => {
  it("a draft with something missing: the room is filled, and Publish is outlined beside it even while the machine would refuse it", () => {
    const refusing = machine({ enabled: false, disabledBecause: "zz no tees are chosen.", wayOut: { says: "Open Event details", href: "/event" } });
    expect(dock({ machine: refusing, on: { offer: true } })).toEqual({
      filled: { kind: "link", says: "Open Event details", href: "/event", own: true },
      second: [PUBLISH],
      line: null,
    });
    // CONTROL: the same with the machine willing is the same Dock: the offer does not ask `enabled`.
    expect(dock({ machine: machine({}), on: { offer: true } })?.second).toEqual([PUBLISH]);
    // Not offered (an assistant, say): no Publish.
    expect(dock({ machine: refusing, on: { offer: false } })?.second).toEqual([]);
  });

  it("publishing is the job and is refused: the way out is the press, never the act", () => {
    const refused = job({ key: "publish", action: LAUNCH_WORDS.act, door: { kind: "press", act: "publish" }, enabled: false, refusal: "zz nobody is entered.", wayOut: { says: "Open Players", href: "/registration" } });
    expect(dock({ job: refused, machine: machine({ enabled: false }) })).toEqual({ filled: { kind: "link", says: "Open Players", href: "/registration", own: false }, second: [], line: null });
    // With no way out there is no press at all: the job card says the reason.
    expect(dock({ job: { ...refused, wayOut: null }, machine: machine({ enabled: false }) })).toBeNull();
  });

  it("an interrupt: its own door is filled, with Publish second", () => {
    const approve = job({ key: "setup", action: "Approve entries", door: { kind: "go", href: "/registration" }, interrupt: true });
    expect(dock({ job: approve, machine: machine({}), on: { offer: true } })).toEqual({
      filled: { kind: "link", says: "Approve entries", href: "/registration", own: true },
      second: [PUBLISH],
      line: null,
    });
  });

  it("a wait: nothing is filled; See entries is outlined, then Publish", () => {
    const wait = job({ key: "waiting", action: "See entries", door: { kind: "go", href: "/registration" } });
    expect(dock({ job: wait, machine: machine({}), on: { offer: true } })).toEqual({
      filled: null,
      second: [{ kind: "link", says: "See entries", href: "/registration", own: true }, PUBLISH],
      line: null,
    });
    // A wait with nothing to open and nothing offered (published, before play): no Dock.
    expect(dock({ job: job({ key: "waiting", action: null, door: { kind: "none" } }), machine: null })).toBeNull();
  });

  it("a draft that is ready: Publish is the one filled press and is not said twice", () => {
    const ready = job({ key: "publish", action: LAUNCH_WORDS.act, door: { kind: "press", act: "publish" } });
    expect(dock({ job: ready, machine: machine({}) })).toEqual({ filled: PUBLISH, second: [], line: null });
  });

  it("results to make final: the button; refused by the machine alone, its sentence is the line and its way out the press", () => {
    const closed = job({ key: "final", action: "Make results final", door: { kind: "press", act: "final" } });
    const complete = machine({ kind: "complete", label: "Make results final" });
    expect(dock({ job: closed, machine: complete })).toEqual({ filled: { kind: "final", says: "Make results final" }, second: [], line: null });
    // The job is a room no longer (every round closed), the machine offers Complete and refuses it: `pressOf`'s last move.
    const idle = job({ key: "setup", action: null, door: { kind: "none" } });
    const refusing = machine({ kind: "complete", label: "Make results final", enabled: false, disabledBecause: "zz a card is disputed.", wayOut: { says: "Open Score entry", href: "/scores" } });
    expect(dock({ job: idle, machine: refusing })).toEqual({ filled: { kind: "link", says: "Open Score entry", href: "/scores", own: false }, second: [], line: "zz a card is disputed." });
  });

  it("a finished event: nothing is filled; the job's own press, if it has one, is outlined", () => {
    const share = job({ key: "share", action: "Share the results", door: { kind: "go", href: "/reports" }, stop: -1 });
    expect(dock({ job: share, machine: machine({ kind: "reopen", label: "Reopen tournament" }) })).toEqual({
      filled: null,
      second: [{ kind: "link", says: "Share the results", href: "/reports", own: true }],
      line: null,
    });
    const reopen = job({ key: "share", action: "Reopen tournament", door: { kind: "press", act: "reopen" }, stop: -1 });
    expect(dock({ job: reopen, machine: machine({ kind: "reopen", label: "Reopen tournament" }) })).toBeNull();
  });

  it("archived: no Dock", () => {
    expect(dock({ archived: "zz archived." })).toBeNull();
    expect(dock({}), "CONTROL: the same job, not archived").not.toBeNull();
  });

  it("while the create is drawn, it keeps the filled press: what would have been filled is outlined, first", () => {
    expect(dock({ machine: machine({}), on: { offer: true }, createDrawn: true })).toEqual({
      filled: null,
      second: [{ kind: "link", says: "Open Event details", href: "/event", own: true }, PUBLISH],
      line: null,
    });
    expect(dock({ machine: machine({}), on: { offer: true }, createDrawn: false })?.filled, "CONTROL").not.toBeNull();
  });
});

describe("while play is suspended, Resume play above the page is the one filled press", () => {
  it("what would have been filled is outlined, first, whatever the job is: score entry, an approval, a round to close, the results", () => {
    const scores = job({ key: "cards", action: "Open score entry", door: { kind: "go", href: "/entry" } });
    const own = (says: string, href: string) => ({ kind: "link", says, href, own: true });
    expect(dock({ job: scores, resumeDrawn: true })).toEqual({ filled: null, second: [own("Open score entry", "/entry")], line: null });
    expect(dock({ job: scores, resumeDrawn: false }), "CONTROL: play is on").toEqual({ filled: own("Open score entry", "/entry"), second: [], line: null });
    const approve = job({ key: "entries", action: "Approve entries", door: { kind: "go", href: "/registration" }, interrupt: true });
    expect(dock({ job: approve, resumeDrawn: true })).toEqual({ filled: null, second: [own("Approve entries", "/registration")], line: null });
    const close = job({ key: "close", action: "Close Round 1", door: { kind: "go", href: "/stages?round=r1" }, roundId: "r1" });
    expect(dock({ job: close, resumeDrawn: true })).toEqual({ filled: null, second: [own("Close Round 1", "/stages?round=r1")], line: null });
    const closed = job({ key: "final", action: "Make results final", door: { kind: "press", act: "final" } });
    expect(dock({ job: closed, machine: machine({ kind: "complete", label: "Make results final" }), resumeDrawn: true })).toEqual({ filled: null, second: [{ kind: "final", says: "Make results final" }], line: null });
  });

  it("in every cell nothing is filled in the Dock, and it holds what it held", () => {
    let moved = 0;
    for (const c of CELLS) {
      const n = nextOf(c);
      const on = organizers(n, c.status.nextAction);
      const stopped = organizers(n, c.status.nextAction, { resumeDrawn: true });
      const at = `${c.family} ${c.phase}`;
      expect(stopped?.filled ?? null, at).toBeNull();
      expect(stopped?.second ?? [], at).toEqual([...(on?.filled ? [on.filled] : []), ...(on?.second ?? [])]);
      expect(stopped?.line ?? null, at).toBe(on?.line ?? null);
      if (on?.filled) moved++;
    }
    expect(moved, "CONTROL: presses were moved").toBeGreaterThan(5);
  });
});

describe("where the Dock's links lead (review 3, M1)", () => {
  // Round 1 is closed and Round 2's draw is owed: the machine's own link, on Rounds & formats, which is not the job's door as written.
  const owed = machine({ kind: "draw", label: "Generate Round 2 pairings", href: "/stages", roundId: "r2" });
  const draw = job({ key: "draw", action: "Make the draw", door: { kind: "go", href: "/stages" }, roundId: "r2" });
  const said = dock({ job: draw, machine: owed })!;
  const led = (role: "admin" | "assistant", shown: string[], previewMode: "build" | null = null) =>
    homeDockAt(said, { job: draw, role, shown: new Set(shown) as Parameters<typeof homeDockAt>[1]["shown"], previewMode }).filled;

  it("a draw owed after Round 1 closes ends on Tee times & draw while that room is shown, as the status card's press does", () => {
    expect(said.filled).toEqual({ kind: "link", says: "Generate Round 2 pairings", href: "/stages?round=r2", own: true });
    expect(led("admin", ["teeTimes"])).toMatchObject({ says: "Generate Round 2 pairings", href: "/foursomes?round=r2" });
    // The person's own role is asked, and an assistant makes the draw too.
    expect(led("assistant", ["teeTimes"])).toMatchObject({ href: "/foursomes?round=r2" });
    // CONTROL: with the room not shown the door is today's.
    expect(led("admin", [])).toMatchObject({ href: "/stages?round=r2" });
    expect(led("admin", ["home"])).toMatchObject({ href: "/stages?round=r2" });
  });

  it("every link the status card's press hands back is moved; a way out is left as the machine wrote it", () => {
    let links = 0;
    for (const c of CELLS) {
      const n = nextOf(c);
      const d = organizers(n, c.status.nextAction);
      const p = jobRefused(n.job) ? null : pressOf(n.job, c.status.nextAction, false, false);
      for (const press of [d?.filled, ...(d?.second ?? [])]) {
        if (press?.kind !== "link") continue;
        if (p?.kind === "link" && press.href === p.href) {
          links++;
          expect(press.own, `${c.family} ${c.phase}`).toBe(true);
        }
        if (jobRefused(n.job)) expect(press.own, `${c.family} ${c.phase} (a way out)`).toBe(false);
      }
    }
    expect(links, "CONTROL: links were asked").toBeGreaterThan(5);
    const out = homeDockAt({ filled: { kind: "link", says: "Open Rounds & formats", href: "/stages?round=r2", own: false }, second: [], line: "zz" }, { job: draw, role: "admin", shown: new Set(["teeTimes"] as const), previewMode: null });
    expect(out).toEqual({ filled: { kind: "link", says: "Open Rounds & formats", href: "/stages?round=r2", own: false }, second: [], line: "zz" });
  });
});

describe("somebody who runs the event and is not its Organizer (U3)", () => {
  it("an act only an Organizer makes is a line and no button", () => {
    const ready = job({ key: "publish", action: LAUNCH_WORDS.act, door: { kind: "press", act: "publish" } });
    expect(dock({ job: ready, machine: machine({}), organizer: false })).toEqual({ filled: null, second: [], line: "Only an Organizer can publish to players." });
    const closed = job({ key: "final", action: "Make results final", door: { kind: "press", act: "final" } });
    expect(dock({ job: closed, machine: machine({ kind: "complete", label: "Make results final" }), organizer: false })).toEqual({
      filled: null,
      second: [],
      line: "Only an Organizer can make results final.",
    });
  });

  it("a room that refuses her is a line and no button; a room that does not is the same filled link", () => {
    expect(dock({ organizer: false, shut: ["/event"] })).toEqual({ filled: null, second: [], line: "Only an Organizer can open Event details." });
    const scores = job({ action: "Open score entry", door: { kind: "go", href: "/scores?round=r1" } });
    expect(dock({ job: scores, organizer: false, shut: ["/event"] })).toEqual({ filled: { kind: "link", says: "Open score entry", href: "/scores?round=r1", own: true }, second: [], line: null });
    // The shut door is asked by its path, whatever the address carries.
    expect(dock({ job: scores, organizer: false, shut: ["/scores"] })?.filled).toBeNull();
  });

  it("the sentence takes the club's word and the act's own, and changes only two first letters", () => {
    const close = job({ action: "Close Round 1", door: { kind: "go", href: "/stages?round=r1" } });
    expect(dock({ job: close, organizer: false, shut: ["/stages"], words: { ...WORDS, organizer: "organiser" } })?.line).toBe("Only an Organiser can close Round 1.");
  });
});

describe("the small answers both sides ask (H4)", () => {
  const out = { says: "Open Score entry", href: "/entry" };
  const closed = job({ key: "final", action: "Make results final", door: { kind: "press", act: "final" } });
  const complete = (over: Partial<NextAction> = {}) => machine({ kind: "complete", label: "Make results final", ...over });

  it("L5: the Dock's way out is the frame's own answer, so one that leads to Home itself is no way out", () => {
    const refused = job({ key: "publish", action: LAUNCH_WORDS.act, door: { kind: "press", act: "publish" }, enabled: false, refusal: "zz nothing is ready." });
    const home = { says: "Open Home", href: "/dashboard?job=publish" };
    expect(wayOutOn("/dashboard", { wayOut: home }, []), "CONTROL: the frame's answer").toBeNull();
    expect(dock({ job: { ...refused, wayOut: home }, machine: machine({ enabled: false }) }), "a filled link to the screen it is drawn on").toBeNull();
    // CONTROL: a way out somewhere else is the filled press, and the two agree.
    expect(wayOutOn("/dashboard", { wayOut: out }, [])).toEqual(out);
    expect(dock({ job: { ...refused, wayOut: out }, machine: machine({ enabled: false }) })?.filled).toEqual({ kind: "link", ...out, own: false });
    // The frame leaves out a way this person may not take; the Dock still says it, as a line with no button.
    expect(wayOutOn("/dashboard", { wayOut: out }, ["/entry"])).toBeNull();
    expect(dock({ job: { ...refused, wayOut: out }, machine: machine({ enabled: false }), organizer: false, shut: ["/entry"] })).toEqual({ filled: null, second: [], line: "Only an Organizer can open Score entry." });
  });

  it("L4: the Publish box is handed to an Organizer, while the machine offers a launch, on an event that is not archived", () => {
    expect(publishHandedTo({ launchOffered: true, organizer: true, archived: null })).toBe(true);
    expect(publishHandedTo({ launchOffered: false, organizer: true, archived: null })).toBe(false);
    expect(publishHandedTo({ launchOffered: true, organizer: false, archived: null })).toBe(false);
    expect(publishHandedTo({ launchOffered: true, organizer: true, archived: "zz archived." })).toBe(false);
  });

  it("the machine refuses the job's own move: held, and the Dock says the machine's sentence over its way out, never the act", () => {
    const refusing = complete({ enabled: false, disabledBecause: "zz 2 results are still waiting to be signed off.", wayOut: out });
    expect(finalHeld(closed, refusing, false)).toBe(true);
    expect(dock({ job: closed, machine: refusing })).toEqual({ filled: { kind: "link", ...out, own: false }, second: [], line: "zz 2 results are still waiting to be signed off." });
    // Not held: the machine is willing; the job is refused itself (the card says that one); the job is not the completion.
    expect(finalHeld(closed, complete(), false)).toBe(false);
    expect(dock({ job: closed, machine: complete() })?.filled).toEqual({ kind: "final", says: "Make results final" });
    expect(finalHeld({ ...closed, enabled: false, refusal: "zz" }, refusing, false)).toBe(false);
    expect(finalHeld(job({}), machine({ enabled: false }), false)).toBe(false);
    expect(finalHeld(closed, null, false)).toBe(false);
  });

  it("More: Reopen whenever the machine offers it, ending early never beside a job that is itself a status move; an Organizer's only", () => {
    const reopen = machine({ kind: "reopen", label: "Reopen tournament" });
    const done = job({ key: "waiting", action: null, door: { kind: "none" }, quiet: true, stop: -1 });
    expect(homeMore({ job: done, machine: reopen, endEarly: null, organizer: true })).toEqual({ reopen, early: null });
    // Refused, it is still handed on: More says the machine's sentence in place of the press.
    const off = machine({ kind: "reopen", label: "Reopen tournament", enabled: false, disabledBecause: "zz" });
    expect(homeMore({ job: done, machine: off, endEarly: null, organizer: true })?.reopen).toBe(off);
    // Golf remains: the job is the round's, and the machine's Complete is behind More.
    const scores = job({ key: "cards", action: "Open score entry", door: { kind: "go", href: "/entry" }, roundId: "r1" });
    expect(homeMore({ job: scores, machine: complete(), endEarly: complete(), organizer: true })).toEqual({ reopen: null, early: complete() });
    // The job is the completion itself: it is the Dock's filled press, and never also under More.
    expect(homeMore({ job: closed, machine: complete(), endEarly: null, organizer: true })).toBeNull();
    // A draft: nothing under More. An assistant: no More at all.
    expect(homeMore({ job: job({}), machine: machine({}), endEarly: null, organizer: true })).toBeNull();
    expect(homeMore({ job: scores, machine: complete(), endEarly: complete(), organizer: false })).toBeNull();
    expect(homeMore({ job: done, machine: reopen, endEarly: null, organizer: false })).toBeNull();
  });

  it("at every family and phase More never holds the move the Dock fills", () => {
    let seen = 0;
    for (const c of CELLS) {
      const n = nextOf(c);
      const d = organizers(n, c.status.nextAction);
      const more = homeMore({ job: n.job, machine: c.status.nextAction, endEarly: null, organizer: true });
      const at = `${c.family} ${c.phase} ${c.moment ?? ""}`;
      // One answer has one filled press by its shape; what is asserted is that More does not offer the same move beside it.
      if (d?.filled?.kind === "final") {
        seen++;
        expect(more?.early ?? null, at).toBeNull();
      }
    }
    expect(seen, "CONTROL: a completion was the filled press somewhere").toBeGreaterThan(0);
  });
});
