import type { Locator, Page } from "@playwright/test";
import { expect } from "./coverage";
import { jobOf, type JobKey } from "./one-answer-table";

/**
 * ONE ANSWER: THE TABLE, THE READ AND THE JUDGE, SHARED (Ajay, 6 Dec 2026).
 *
 * `one-answer-every-state.spec.ts` (one medal) and `one-answer-families.spec.ts` (a knockout, a club league, a team cup)
 * both read the redesigned dashboard (`/dashboard?stepper=1&build=1`, where the new Home is shown: K7) and put each surface's text through the ONE table
 * `JOBS` (`one-answer-table.ts`), so there is one table and no second copy. A surface whose text names no job in the table is a finding (the
 * table is the oracle; extend it, never loosen a check).
 *
 * `judge` is PURE (a `Read` in, findings out), so the families spec can hold a control: one surface's text swapped must
 * produce a finding, with no browser and no fixture.
 *
 * WHERE THE SURFACES ARE ON THE NEW HOME (K7 piece H2, the Dock; 28 Dec 2026). The stepper draws no Now box there and the status
 * card no job, so the answer is read where Home now says it, and the field names of `Read` are kept:
 *
 *   trackNow / trackNowText   the job, said once in Home's card: its heading and, refused, the machine's sentence under it
 *                             (it was the track's Now line). A stop marked Now with no job in the card fails outright
 *   head                      the h1 in the card's band
 *   card / cardText           the Dock's own line, said in place of a press or beside one ("Only an Organizer can ...", a
 *                             completion the machine refuses). It joins the answer only where it says anything (it was the status card)
 *   primaries                 every filled press that names a job: the Dock's (`.c-primary`) and any other (`.btn-primary`)
 *   unnamed                   every filled press that names none, by its words: each is a finding. Not read as one: the create's own
 *                             button, and what stands in a dialog. Allowed by the judge: the Dock's way out while the job is refused
 *   refused / filled          no button refuses on the new Home: a refused job is never a press, and the Dock's one filled press
 *                             is the machine's way out, which names its room and not the job
 *   createDrawn / second      while Home draws the create (nothing is on at the club) the create keeps the filled press and the
 *                             job's own press is the Dock's first outlined one
 *   resume                    play is suspended: the kicker says Waiting and there IS one filled press, Resume play, above the page
 *
 * NOT HELD HERE ANY MORE: what is left of the status card under the job (the line under "Play over", More, Reopen, the notices).
 * It has no name or mark to be found by; it needs one before it can be read against the answer again.
 */

export const ZONE = process.env.E2E_TZ || "America/New_York";

export { JOBS, jobOf, type JobKey } from "./one-answer-table";

export const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * Text of the first match AS A PERSON SEES IT, or "" if it is gone. `innerText`, not `textContent`: textContent glues the
 * children together ("Tournament statusLive"), so a word-boundary check never matched. The 3 s deadline stays: a re-render
 * between count() and the read must not wait out the test (it hung 8 minutes).
 */
const txt = (l: Locator) => l.first().innerText({ timeout: 3000 }).catch(() => "");

export interface Read {
  trackNow: JobKey | null;
  trackNowText: string;
  /** Lines What's next gives THIS (the open) event. By design none: the open event's job is its home's head and its status card. */
  nextLines: Array<{ key: JobKey | null; text: string }>;
  /** The home's head, "<event> · <phase>" (the page's h1). It joins the one answer only where it names a job (Upcoming). */
  headText: string;
  head: JobKey | null;
  /** The Dock's own line ("Only an Organizer can make results final."), or "" where it says nothing. */
  card: JobKey | null;
  cardText: string;
  primaries: Array<{ key: JobKey; name: string }>;
  /** Every other filled press on the page, by its words: one that names no job in the table. The create's own and a dialog's are left out. */
  unnamed: string[];
  /** The machine refuses the job (`data-home-refused` on the job card). */
  refused: boolean;
  /** The job is only a wait (the card's kicker is "Waiting"): its way in, if it has one, is offered outlined and never filled. */
  waiting: boolean;
  /** Every filled press in Home's Dock, by its words, whether or not they name a job. */
  filled: string[];
  /** The Dock's outlined presses, in the order they are drawn. */
  second: string[];
  /** Home draws the create itself (nothing is on at the club): it keeps the filled press. The copy card has the same mark and is not it. */
  createDrawn: boolean;
  count: { text: string; of: number | null; drawn: number; optionalDrawn: number; optionalFigure: number | null };
  stops: Array<{ label: string; state: string; word: string }>;
  hasNow: boolean;
}

/**
 * WHERE THE TRACK IS READ. On a desktop the frame's rail draws it (RD-15) and the stepper's own track stands aside; on a phone the
 * stepper draws it. The same facts either way: each stop, its state and its word, the Now, and the count over its group.
 */
const IN_STEPPER = { now: '.ls-track [aria-current="step"]', title: ".ls-title", group: ".ls-phase", groupTitle: ".ls-phase-title", stop: ".ls-stop", label: ".ls-stop-label", word: ".ls-stop-word" };
const IN_RAIL: typeof IN_STEPPER = { now: '.sh-rail [aria-current="step"]', title: '.sh-rail [data-group] > .sh-group:text-matches("[0-9]+ of [0-9]+ done")', group: ".sh-rail [data-group]", groupTitle: ".sh-group", stop: ".sh-row[data-state]", label: ".sh-link", word: ".sh-word" };

const stopsOf = async (page: Page, at: typeof IN_STEPPER) => {
  const rows = page.locator(at === IN_RAIL ? `.sh-rail ${at.stop}` : `.ls-track ${at.stop}`);
  const n = await rows.count();
  const out: Read["stops"] = [];
  for (let i = 0; i < n; i += 1) {
    const r = rows.nth(i);
    out.push({
      label: squash(await txt(r.locator(at.label))),
      state: (await r.getAttribute("data-state")) ?? "",
      word: squash(await txt(r.locator(at.word))),
    });
  }
  return out;
};

/** What the four surfaces say now. Waits for the page to have drawn first, so an absence is an absence. */
export async function read(page: Page, eventName: string): Promise<Read> {
  await page.goto("/dashboard?stepper=1&build=1");
  await expect(page.locator(".ls:visible, .sh-rail:visible").first(), "the track is not drawn").toBeVisible();
  await expect(page.locator("main").getByRole("heading", { level: 1 }).first(), "Home's card is not drawn").toBeVisible();

  const at = (await page.locator(".sh-rail").isVisible()) ? IN_RAIL : IN_STEPPER;
  const nowStop = page.locator(at.now);
  const hasNow = (await nowStop.count()) > 0;
  // THE JOB, SAID ONCE, IN HOME'S CARD (K7, H2): the heading and, refused, the machine's sentence under it. The stepper has no Now box.
  const jobCard = page.locator("main section.h-job");
  const nowLine = page.locator("main #home-job");
  const kicker = jobCard.locator("[data-home-kicker]");
  let trackNowText = "";
  let refused = false;
  let waiting = false;
  if (hasNow) {
    // A Now stop with no job in the card is the selector or the app broken, never a reason to read another element's words: the old class
    // was removed from the track and the fallback read "Round 1 Now" for three weeks (#1832). It fails the test outright, not as a finding.
    await expect(nowLine, "a stop is marked Now but Home's card says no job: the selector or the app has changed").toHaveCount(1);
    await expect(kicker, "a stop is marked Now but the job has no kicker (Now, Needs you or Waiting)").toHaveCount(1);
    refused = (await jobCard.getAttribute("data-home-refused")) !== null;
    // Its own letters, not as painted: the sheet draws the kicker in capitals, and `innerText` answers "WAITING".
    waiting = squash((await kicker.textContent()) ?? "") === "Waiting";
    const why = jobCard.locator("[data-home-refusal]");
    trackNowText = squash(`${await nowLine.innerText()} ${(await why.count()) > 0 ? await why.innerText() : ""}`);
    expect(trackNowText, "the job's line is empty").not.toBe("");
  } else {
    await expect(kicker, "Home's card says Now, Needs you or Waiting with no stop marked Now").toHaveCount(0);
  }
  await expect(page.locator(".ls-now"), "the stepper says the Now a second time on the new Home").toHaveCount(0);

  // The club's other events (the aside's list; a member's is still named "What's next"): every line that names THIS event.
  const next = page.locator('main [data-home-part="others"], main section[aria-label="What\'s next"]');
  const rows = next.locator("[data-job]").filter({ hasText: eventName });
  const nextLines: Read["nextLines"] = [];
  for (let i = 0; i < (await rows.count()); i += 1) {
    const text = squash(await txt(rows.nth(i)));
    nextLines.push({ key: jobOf(text), text });
  }

  // The head: the page's own h1, or the h1 in the band of Home's card while `home` is shown (K7). One of the two is drawn, never both.
  const headText = squash(await txt(page.locator("h1.page-title, [data-home-card] h1")));
  // The Dock's own line, where it says anything; its filled and its outlined presses, by their words.
  const dock = page.locator("main [data-home-dock] .r-dock");
  const dockLine = dock.locator(".r-dock-line");
  const cardText = (await dockLine.count()) > 0 ? squash(await txt(dockLine)) : "";
  const wordsOf = async (l: Locator) => {
    const out: string[] = [];
    for (let i = 0; i < (await l.count()); i += 1) if (await l.nth(i).isVisible()) out.push(squash(await txt(l.nth(i))));
    return out;
  };
  const filled = await wordsOf(dock.locator(".c-primary"));
  const second = await wordsOf(dock.locator(".r-second"));
  const CREATE = '[data-new-tournament][aria-label="Create tournament"]';
  const createDrawn = (await page.locator(`main ${CREATE}`).count()) > 0;

  // Every visible filled control: the Dock's and any other, with the job it names, or among the unnamed.
  const controls = page.locator(".btn-primary, .c-primary");
  const primaries: Read["primaries"] = [];
  const unnamed: string[] = [];
  const apart = page.locator(`${CREATE}, ${CREATE} *, [role="dialog"] *, [role="alertdialog"] *, dialog *`);
  for (let i = 0; i < (await controls.count()); i += 1) {
    const c = controls.nth(i);
    if (!(await c.isVisible())) continue;
    const name = squash(await txt(c));
    const key = jobOf(name);
    if (key) primaries.push({ key, name });
    else if ((await c.and(apart).count()) === 0) unnamed.push(name);
  }

  // The count: "Set up · 4 of 5 done · 2 optional"; the stops drawn in THAT group.
  const title = squash(await txt(page.locator(at.title)));
  const m = title.match(/(\d+) of (\d+) done(?:\s*·\s*(\d+) optional)?/i);
  const group = title.split("·")[0].trim();
  const phase = page.locator(at.group).filter({ has: page.locator(at.groupTitle, { hasText: group }) }).first();
  let drawn = 0;
  let optionalDrawn = 0;
  if (group && (await phase.count()) > 0) {
    const inPhase = phase.locator(at.stop);
    drawn = await inPhase.count();
    for (let i = 0; i < drawn; i += 1) {
      if (/Optional|Not used/i.test(squash(await txt(inPhase.nth(i))))) optionalDrawn += 1;
    }
  }

  return {
    trackNow: hasNow ? jobOf(trackNowText) : null,
    trackNowText,
    nextLines,
    headText,
    head: jobOf(headText),
    card: cardText === "" ? null : jobOf(cardText),
    cardText,
    primaries,
    unnamed,
    refused,
    waiting,
    filled,
    second,
    createDrawn,
    count: { text: title, of: m ? Number(m[2]) : null, drawn, optionalDrawn, optionalFigure: m?.[3] ? Number(m[3]) : null },
    stops: await stopsOf(page, at),
    hasNow,
  };
}

/**
 * One state: hold the four surfaces to one answer, the count to the stops drawn, and the primary button to the job.
 * Returns the findings, each beginning with `state`. PURE.
 */
export function judge(r: Read, state: string, expected: JobKey[]): string[] {
  const out: string[] = [];
  const say = (s: string) => out.push(`${state}: ${s}`);

  // ONE ANSWER: the job in Home's card, the home's head (where it names a job), the Dock's line (where it says anything), the filled press.
  // What's next is NOT one of the open event's surfaces: it lists the OTHER events (this one is filtered out since #954), so a
  // line there for this event is itself a finding, and counting its absence as "none" would swallow every real disagreement.
  const named = new Map<string, JobKey | null>();
  named.set(`job card ("${r.trackNowText}")`, r.hasNow ? r.trackNow : "none");
  if (r.head !== null) named.set(`home head ("${r.headText}")`, r.head);
  if (r.cardText !== "") named.set(`Dock's line ("${r.cardText.slice(0, 140)}")`, r.card);
  for (const [who, key] of named) if (key === null) say(`${who} names no job in the table`);
  const keys = new Set([...named.values()].filter((k): k is JobKey => k !== null));
  if (r.nextLines.length > 0) say(`What's next lists the open event (by design it has no line for it): ${r.nextLines.map((l) => `"${l.text}"`).join(" | ")}`);
  if (keys.size > 1) say(`the surfaces name different jobs: ${[...named].map(([w, k]) => `${w} = ${k}`).join(" | ")}`);
  if (keys.size === 1 && !expected.includes([...keys][0])) say(`they agree on "${[...keys][0]}" but the order of the sequence wants ${expected.join(" or ")}`);

  // The primary button: exactly one carries the job's words; none while the job is a wait or nothing.
  const job = keys.size === 1 ? [...keys][0] : expected[0];
  const mine = r.primaries.filter((p) => p.key === job);
  // While Home draws the create, the create keeps the filled press and the job's own is the Dock's first outlined one.
  const demoted = r.createDrawn && mine.length === 0 && r.second.length > 0 && jobOf(r.second[0]) === job;
  if (r.refused) {
    // NO BUTTON REFUSES: the refused act is never a press, and the one filled press is the machine's way out (it names its room).
    if (mine.length > 0) say(`the job "${job}" is refused and is still drawn as a filled press: ${mine.map((p) => p.name).join(" | ")}`);
    // Counted together, a press that names a job and one that does not: the way out names its room, so either alone may read one.
    if (r.filled.length > 1 || r.primaries.length + r.unnamed.length > 1) say(`more than one filled press while the job is refused (${[...r.primaries.map((p) => p.name), ...r.unnamed].join(" | ")}); there is one way out`);
  } else if (job !== "resume" && (r.waiting || job === "wait" || job === "none")) {
    // A wait's own way in ("See entries") is offered outlined, never urged: nothing filled names a job.
    if (r.primaries.length > 0) say(`a primary button while the job is "${r.waiting ? "wait" : job}": ${r.primaries.map((p) => p.name).join(", ")}`);
  } else if (mine.length !== 1 && !demoted) {
    say(`${mine.length} primary controls carry the job "${job}" (${mine.map((p) => p.name).join(" | ") || "none"}); there must be exactly one`);
  }
  // Resume play is a wait by its kicker and has its press, so what else is filled beside it is asked too.
  const others = r.refused || (r.waiting && job !== "resume") ? [] : r.primaries.filter((p) => p.key !== job && job !== "none");
  if (others.length > 0) say(`a primary control names another job: ${others.map((p) => `${p.name} (${p.key})`).join(", ")}`);
  // A filled press whose words name no job is never dropped: the one allowed is the Dock's way out while the job is refused (it names its room).
  const wayOutAt = r.refused ? r.unnamed.indexOf(r.filled[0] ?? "") : -1;
  const strays = r.unnamed.filter((_, i) => i !== wayOutAt);
  if (strays.length > 0) say(`a filled press names no job in the table: ${strays.map((name) => `"${name}"`).join(" | ")}`);

  // THE COUNT equals the stops drawn, optional counted apart.
  if (r.count.of === null) say(`the track has no "k of N done" count ("${r.count.text}")`);
  else {
    const required = r.count.drawn - r.count.optionalDrawn;
    if (r.count.of !== required) {
      say(`the count says "of ${r.count.of}" but ${required} required stops are drawn (${r.count.drawn} drawn, ${r.count.optionalDrawn} optional): "${r.count.text}"`);
    }
    if (r.count.optionalDrawn > 0 && r.count.optionalFigure !== r.count.optionalDrawn) {
      say(`${r.count.optionalDrawn} optional stops are drawn but the count does not say so: "${r.count.text}"`);
    }
  }

  // One Now.
  if (expected[0] !== "none" && !r.hasNow) say("no stop is marked Now");
  return out;
}

/** Under a lock no stop reads "To do", and a skipped Flights reads "Not used". */
export function judgeLocked(r: Read, state: string): string[] {
  const out: string[] = [];
  for (const s of r.stops) {
    if (/Flights|Prizes/i.test(s.label) && /To do/i.test(s.word)) out.push(`${state}: "${s.label}" reads "To do" under a lock`);
  }
  const flights = r.stops.find((s) => /Flights/i.test(s.label));
  if (flights && !/Not used|\d+ flight/i.test(flights.word)) out.push(`${state}: Flights is skipped and reads "${flights.word}", not "Not used"`);
  return out;
}

/** A final event has no open stop and no stop marked Now. */
export function judgeFinal(r: Read, state: string): string[] {
  const out: string[] = [];
  const open = r.stops.filter((s) => ["now", "todo", "held"].includes(s.state));
  if (open.length > 0) out.push(`${state}: a final event has ${open.length} open stop(s): ${open.map((s) => `${s.label} (${s.word})`).join(", ")}`);
  if (r.hasNow) out.push(`${state}: a stop is still marked Now on a final event`);
  return out;
}
