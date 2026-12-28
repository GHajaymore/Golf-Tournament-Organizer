import { expect, type Page } from "@playwright/test";
import { END_EARLY } from "../src/lib/domain/lifecycle-track";
import { LAUNCH_WORDS } from "../src/lib/domain/launch-words";
import { expectScopeLock, LOCKED_COMPLETED, LOCKED_LIVE } from "./expect-tournament-locks";
import { openDisclosure } from "./console/index";
import { trackDrawn } from "./console/track";

/**
 * WHAT THE TOURNAMENT SAYS, ASKED OF EVERY PANEL THAT SAYS IT (state machine
 * PR 3; QA, panel 8.4).
 *
 * The state machine (`tournamentStatus(facts)`) answers "which step is it on,
 * what is next, and why not yet" once; the screens draw that answer in several
 * places. A disagreement between two of them is exactly the fault the machine
 * was built to end (D1: a Launch button that works under a checklist and a
 * journey card that say setup is not done). So one helper reads them ALL, at
 * every step a spec walks, and fails on the first that says otherwise:
 *
 *   the context bar's chip           every console screen (`EventContextBar`)
 *   the status card's chip           the dashboard (`LifecycleBar`)
 *   the one next action              the dashboard's status card, with its
 *                                    refusal in place and the way out
 *                                    (`RefusedAction`)
 *   "Still to set up"                the dashboard's checklist
 *   the track's count and part       the dashboard (`LifecycleStepper`, drawn in full on
 *                                    the event home; it replaced the set-up rail and the
 *                                    journey card, both deleted with its switch, B5)
 *
 * It navigates to the dashboard (and to Rounds & formats first when `lock` is
 * asked), so call it where the next step of a walk can start from there.
 */
export interface TournamentSays {
  /**
   * The machine's chip: "Setting up", "Setting up · results in", "Live", "Play over", "Completed". While it is "Live" the dashboard's
   * card says the event's ONE phase word instead (`cardTagOf`, 12 Dec 2026): Upcoming before the day, Live on it, Between rounds between
   * two; the helper holds it to the title's word. The timeline still says the machine's.
   */
  chip: string;
  /**
   * THE LOCK, as Rounds & formats' banner says it at this stage (J13's third column; state
   * machine PR 5b) — asked FIRST, so the helper still ends where it always did:
   *   "open"       nothing is locked: no "Locked" banner, no correction offered (setting up);
   *   "live"       "Rounds · Locked because the tournament is live." and the Organizer's
   *                "Make a committee correction" (launched: live, or play over);
   *   "completed"  "Rounds · Locked because the tournament is completed.", the way out a link
   *                to Reopen on the dashboard, and NO correction offered (Rule 20.2e).
   * The rounds are a scope the blanket covers in every family, so this one banner is the same
   * question in each. A scope with its own rule (a flighted knockout's draw) is asked beside it.
   */
  lock?: "open" | "live" | "completed";
  /** The line under "Play over" — "Every round closed · results not released" — or null for none. */
  chipDetail?: string | null;
  /** THE one button's words on the dashboard's status card, or null for none. */
  nextAction: string | null;
  /** Refused in place: part of the reason, and the way out under it. Null: the button is live. */
  refused?: { because: string | RegExp; wayOut: { says: string; href: string } } | null;
  /**
   * The track on Home (the stepper's head and its Set up stops), and the dashboard's "Still to set up":
   *   `{ holds }`            a step holds launch — the checklist names it, and the track counts Set up with that stop
   *                          and Launch still open;
   *   `{ ready, optional }`  nothing holds — the track counts Set up with Launch open, its Now IS Launch (A4: a step open
   *                          that holds nothing never takes it), and no "Still to set up" card. `optional` names the
   *                          steps open that hold nothing, for the spec's reader;
   *   `null`                 past launch — no set-up stop open, and the track counts another part.
   * `done` and `of` were the deleted set-up rail's count (B5, 10 Dec 2026) and are kept only so a spec can say them: the track
   * counts over its own stops (`countWords`), and the helper checks that count against the stops it draws.
   */
  setup?: { holds: string; done?: number; of?: number } | { ready: true; done?: number; of?: number; optional: string[] } | null;
  /** The part the track's head counts: Set up (through launch), Play (the rounds), Finish (results final, the winners). */
  part?: "Set up" | "Play" | "Finish";
  /**
   * An INTERRUPT the track names out of order (`event-next.ts`, "Interrupts name their own stop"): strokes to give or correct, entries
   * to approve, a lineup. Its stop is the Now, so past launch the head counts that stop's part (Entries is a Set up stop) and that one
   * set-up stop is open; `stop` is its label, `text` part of the Now's line.
   */
  interrupt?: { stop: string; text: string | RegExp };
  /**
   * The tournament's own job, once on the secretary's home (state machine PR 6). Since S3 it is the status card's press and the home
   * lists only the club's OTHER events, so either value asserts that What's next holds no line for this tournament.
   */
  home?: { text: string | RegExp; action: string } | null;
  /**
   * Also ask Rounds & formats' "Course day" timeline (`/stages?view=timeline`, behind its switch;
   * state machine PR 5c, J16): its chip, the line under it, and the lead of its "Needs you" strip
   * must say what the dashboard's status card says — the one next action, refused in place with
   * the same reason. A completed tournament's strip leads with nothing (Reopen is a remedy, not a need).
   */
  timeline?: boolean;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** The dashboard's lifecycle buttons — never "Unlock configuration" or a quick action. */
const LIFECYCLE = /^(Launch|Complete|Reopen|Generate|Set |End this event early)/;

export async function expectTournamentSays(page: Page, says: TournamentSays): Promise<void> {
  if (says.lock !== undefined) {
    await expectScopeLock(
      page,
      "/stages",
      says.lock === "open"
        ? null
        : says.lock === "live"
          ? { scope: "Rounds", because: LOCKED_LIVE, wayOut: "correction" }
          : { scope: "Rounds", because: LOCKED_COMPLETED, wayOut: { says: "Reopen it on the dashboard", href: "/dashboard" } },
    );
  }
  await page.goto(`/dashboard?bust=${Date.now()}`);
  // The machine's chip is said ONCE on a screen (the panel, 9 Nov): with the track drawn for every event (on for good, 10 Dec 2026)
  // the context bar draws no chip (`chip={!track}`), and the status card says it, with the line under it.
  const card = page.locator(".card").filter({ has: page.locator(".card-kicker", { hasText: "Tournament status" }) });
  const tag = card.locator(".tag").first();
  if (says.chip.startsWith("Live")) {
    await expect(tag, "the dashboard's chip is not a launched event's").toHaveText(/^\s*(Upcoming|Live|Between rounds|Play over)( · Suspended)?\s*$/, { timeout: 30_000 });
    const word = squash(await tag.innerText());
    if (says.chip.includes("Suspended")) expect(word, "the dashboard's chip does not say play is suspended").toContain("Suspended");
    // One word on the page: the card's tag is the phase the title gives ("<name> · Upcoming").
    const title = squash(await page.locator("main h1").first().innerText());
    expect(title.endsWith(` · ${word.replace(" · Suspended", "")}`) || title.endsWith(` · ${word}`), `the card's tag says "${word}" under the title "${title}"`).toBe(true);
  } else await expect(tag, "the dashboard's chip").toHaveText(says.chip, { timeout: 30_000 });
  await expect(page.locator(".event-context-bar .tag"), "the context bar says the chip a second time beside the track").toHaveCount(0);
  if (says.chipDetail !== undefined) {
    if (says.chipDetail === null) await expect(card, "a second line under the chip").not.toContainText("results not released");
    else await expect(card, "the line under the chip").toContainText(says.chipDetail);
  }

  if (says.nextAction === null) {
    await expect(card.getByRole("button", { name: LIFECYCLE }), "a next action is offered").toHaveCount(0);
    await expect(card.getByRole("link", { name: LIFECYCLE }), "a next action is offered").toHaveCount(0);
  } else {
    // While golf remains to be played, completing is "End this event early…" behind the card's More
    // (the PM, 10 Nov): open it first, as an organizer would.
    if (says.nextAction === END_EARLY) {
      const more = card.getByRole("button", { name: "More actions", exact: true });
      await expect(more, "the card has no More to end the event early").toBeVisible();
      await openDisclosure(more);
    }
    const action = card.getByRole("button", { name: says.nextAction }).or(card.getByRole("link", { name: says.nextAction })).first();
    await expect(action, `the next action is not "${says.nextAction}"`).toBeVisible();
    if (says.refused) {
      await expect(action, "a refused action looks pressable").toHaveAttribute("aria-disabled", "true");
      const reason = page.locator(`#${await action.getAttribute("aria-describedby")}`);
      await expect(reason, "the refusal is not said under the button").toContainText(says.refused.because);
      await expect(reason.getByRole("link", { name: says.refused.wayOut.says }), "the refusal has no way out").toHaveAttribute("href", says.refused.wayOut.href);
    } else if (says.refused === null) {
      await expect(action, "the action is refused").not.toHaveAttribute("aria-disabled", "true");
    }
  }

  if (says.home !== undefined) {
    // S3: What's next lists the club's OTHER events. This tournament's own job is its status card's press (asserted above through
    // `nextAction`), so the home draws NO line for it, whatever `home` says: the fixture's club runs this one tournament, so the
    // list holds no line at all. (The words of the job's line are the card's now; `home.text` is kept only so a spec can say it.)
    const next = page.getByRole("region", { name: "What's next" });
    await expect(next, "the dashboard has no What's next").toBeVisible();
    await expect(next.locator("[data-job]"), "the home drew a line for the tournament that is open").toHaveCount(0);
  }

  const stillToDo = page.locator(".card").filter({ has: page.locator(".card-kicker", { hasText: /Still to set up|Getting started/ }) });
  if (says.setup && "holds" in says.setup) {
    await expect(stillToDo, "the dashboard's checklist does not name the step that holds launch").toContainText(says.setup.holds);
  } else if (says.setup !== undefined) {
    // Nothing holds (or it is launched): no checklist waits on the organizer.
    await expect(stillToDo, "the dashboard says setup is not finished while nothing holds launch").toHaveCount(0);
  }

  if (says.setup !== undefined || says.part !== undefined) await expectTrackSays(page, says);
  if (says.timeline) await expectTimelineSays(page, says);
}

/**
 * THE TRACK SAYS IT TOO (asked on the dashboard, where the event home draws it in full): its head's part and count, and its
 * Set up stops, against `says` and against the checklist above it. Called before the timeline, which leaves the page.
 */
async function expectTrackSays(page: Page, says: TournamentSays): Promise<void> {
  // THE TRACK, ON HOME (the stepper, on for good since 10 Dec 2026). The set-up rail and the journey card it replaced are deleted
  // (B5), so the count and the part are asked of the track, on the page already open: the event home draws it in full, itself or, at
  // a desk in the new frame, in the rail beside it (`trackDrawn`). The Now box is the page's own in both.
  const track = page.locator("section.ls:not(.ls-folded)");
  const { head, stops } = await trackDrawn(page);
  await expect(head, "the event home draws no track").toHaveText(/^(Set up|Play|Finish) · \d+ of \d+ done/, { timeout: 30_000 });
  const count = /^(Set up|Play|Finish) · (\d+) of (\d+) done/.exec(squash(await head.innerText()))!;
  const [part, done, of] = [count[1], Number(count[2]), Number(count[3])];
  await expect(head, "the track's count is not on the screen").toBeVisible();
  const setupStops = stops("setup");
  if (says.setup && "holds" in says.setup) {
    // A step holds launch: the track counts Set up with that step and Launch both still open, and the step the checklist names
    // is not Done on the track (one answer).
    expect(part, "the track counts another part while setup holds launch").toBe("Set up");
    expect(done, `the track's count (${done} of ${of}) leaves no step besides Launch open`).toBeLessThanOrEqual(of - 2);
    const held = setupStops.filter({ hasText: says.setup.holds });
    await expect(held.first(), `the track has no ${says.setup.holds} stop`).toBeVisible();
    await expect(held.first(), `the track marks ${says.setup.holds} Done while the checklist names it`).not.toHaveAttribute("data-state", "done");
  } else if (says.setup) {
    // Nothing holds: the track counts Set up with Launch still open, and its Now IS Launch. A step the machine leaves open that
    // does not hold launch (a later round's day) reads Done on the track and is said on the round's own Play stop and in the
    // launch dialog (the Golf Product Lead, 10 Dec 2026, A4): it is never the Now.
    expect(part, "the track counts another part while ready to publish").toBe("Set up");
    expect(done, `the track's count (${done} of ${of}) has nothing left to do, not even Launch`).toBeLessThan(of);
    const launch = setupStops.filter({ hasText: LAUNCH_WORDS.act });
    await expect(launch.first(), "the track has no Launch stop").toBeVisible();
    await expect(launch.first(), "the track marks Launch Done before publishing").not.toHaveAttribute("data-state", "done");
    await expect(launch.first(), "the track's Now is not Launch while nothing holds it").toHaveAttribute("data-state", "now");
    // The kicker is set in capitals by its style (`text-transform`), and innerText returns what is drawn: compare without case.
    const now = squash(await track.locator(".ls-now-kick").innerText());
    expect(now.toLowerCase(), `the track's Now (${now}) is not Launch while nothing holds it`).toContain(LAUNCH_WORDS.act.toLowerCase());
  } else if (says.setup === null && says.interrupt) {
    // Launched, and an interrupt names its own stop: that stop is the Now and the only set-up stop open.
    const now = squash(await track.locator(".ls-now-kick").innerText()).toLowerCase();
    expect(now, `the track's Now (${now}) is not the interrupt's stop`).toContain(says.interrupt.stop.toLowerCase());
    await expect(track.locator(".ls-now-text"), "the track's Now does not say the interrupt").toContainText(says.interrupt.text);
    const open = setupStops.and(page.locator('[data-state="todo"], [data-state="now"]'));
    await expect(open, "a launched tournament has a set-up stop open besides the interrupt's").toHaveCount(1);
    await expect(open.first(), "the open set-up stop is not the interrupt's").toHaveAttribute("data-state", "now");
  } else if (says.setup === null) {
    expect(part, "a launched tournament's track still counts Set up").not.toBe("Set up");
    await expect(setupStops.and(page.locator('[data-state="todo"], [data-state="now"]')), "a launched tournament has a set-up stop open").toHaveCount(0);
  }
  if (says.part) expect(part, "the track's head counts another part").toBe(says.part);
}

/**
 * THE TIMELINE SAYS IT TOO (PR 5c, J16). Rounds & formats as "Course day" draws the machine's
 * chip above the rounds (`TimelineStep`) and leads its "Needs you" strip with the machine's next
 * action (`NeedsYou`, through `courseDayOf`) — the same `tournamentStatusFor` the context bar on the
 * same page reads, so the two are held to each other here as well as to `says`.
 */
async function expectTimelineSays(page: Page, says: TournamentSays): Promise<void> {
  await page.goto(`/stages?view=timeline&bust=${Date.now()}`);
  const step = page.locator(".rt-hero-step");
  // A launched event says the status card's word (`cardTagOf`, 11 Dec 2026): "Live" only on a day of play, so a launched fixture reads
  // Upcoming, Between rounds or Play over off its day, exactly as the dashboard's card above allows.
  const chipSays = says.chip.startsWith("Live") ? /^\s*(Upcoming|Live|Between rounds|Play over)( · Suspended)?\s*$/ : says.chip;
  await expect(step.locator(".tag"), "the timeline's chip").toHaveText(chipSays, { timeout: 30_000 });
  // The bar above draws no chip beside the track (one screen says it once): the timeline's chip is held to the dashboard's, above.
  await expect(page.locator(".event-context-bar .tag"), "the context bar says the chip a second time beside the track").toHaveCount(0);
  if (says.chipDetail) await expect(step, "the line under the timeline's chip").toContainText(says.chipDetail);
  else if (says.chipDetail === null) await expect(step, "a second line under the timeline's chip").not.toContainText("results not released");

  const lead = page.locator(".rt-need-next");
  if (says.nextAction === null || says.chip === "Completed") {
    await expect(lead, "the timeline leads with a next action the dashboard does not offer").toHaveCount(0);
    return;
  }
  // The timeline (still behind its own `?view=timeline` switch) leads with the MACHINE's next action as
  // it gives it; the lifecycle stepper's PR (B03) left it alone. So where the dashboard's card says
  // "End this event early…" behind More, the timeline says the machine's own "Make results final",
  // with the same refusal and way out.
  const timelineSays = says.nextAction === END_EARLY ? "Make results final" : says.nextAction;
  const action = lead.getByRole("button", { name: timelineSays }).or(lead.getByRole("link", { name: timelineSays })).first();
  await expect(action, `the timeline's next action is not "${timelineSays}"`).toBeVisible();
  if (says.refused) {
    await expect(action, "the timeline's refused action looks pressable").toHaveAttribute("aria-disabled", "true");
    const reason = page.locator(`#${await action.getAttribute("aria-describedby")}`);
    await expect(reason, "the timeline does not say the dashboard's refusal").toContainText(says.refused.because);
    if (says.refused.wayOut.href === "/stages") {
      // Put right on this very screen: the way out opens the round concerned, in place.
      await expect(lead.getByRole("button", { name: /^Open / }), "the timeline's refusal has no way out").toBeVisible();
    } else {
      await expect(reason.getByRole("link", { name: says.refused.wayOut.says }), "the timeline's refusal has no way out").toHaveAttribute("href", says.refused.wayOut.href);
    }
  } else if (says.refused === null) {
    await expect(action, "the timeline refuses what the dashboard allows").not.toHaveAttribute("aria-disabled", "true");
  }
}
