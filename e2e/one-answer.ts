import type { Locator, Page } from "@playwright/test";
import { expect } from "./coverage";

/**
 * ONE ANSWER: THE TABLE, THE READ AND THE JUDGE, SHARED (Ajay, 6 Dec 2026).
 *
 * `one-answer-every-state.spec.ts` (one medal) and `one-answer-families.spec.ts` (a knockout, a club league, a team cup)
 * both read the redesigned dashboard (`/dashboard?stepper=1&build=1`) and put each surface's text through the ONE table
 * `JOBS`, so there is one table and no second copy. A surface whose text names no job in the table is a finding (the
 * table is the oracle; extend it, never loosen a check).
 *
 * `judge` is PURE (a `Read` in, findings out), so the families spec can hold a control: one surface's text swapped must
 * produce a finding, with no browser and no fixture.
 */

export const ZONE = process.env.E2E_TZ || "America/New_York";

export type JobKey = "entries" | "strokes" | "settle" | "guests" | "lineup" | "draw" | "publish" | "wait" | "score" | "close" | "final" | "award" | "none";

/** Words to a job, most specific first. The ONE table every surface goes through. COUPLING: it must equal `ACT_WORDS` of `event-next.ts` once S1 merges (a unit test then checks each act word maps to its key). */
export const JOBS: Array<{ key: JobKey; re: RegExp }> = [
  { key: "final", re: /Make results final/i },
  { key: "award", re: /Award prizes|Winners (&|and) money/i },
  // A league held on a round with every match over (`heldRoundWords`): its one press closes it. Before "score", whose words it shares.
  { key: "close", re: /(all \d+ matches|the match is) finished\. .+ opens on /i },
  // A league held on a round by a match still out (`heldRoundWords`, `ACT_WORDS.openRoundScores`). Before "close": its sentence ends "or when you close Round 1".
  { key: "score", re: /Open (Round|Week|Session) \d+ scores|matches finished\. .+ opens (when|on) /i },
  { key: "close", re: /Close (Round|Week|Session) \d+|Close the round/i }, // `ACT_WORDS.closeRound(label)`: the machine's own label, so a league reads Week, a cup Session
  { key: "score", re: /score entry|Enter scores|\d+ of \d+ cards in/i },
  { key: "publish", re: /Publish to players|Launch/i },
  { key: "draw", re: /tee sheet|tee times|\bdraw\b/i },
  { key: "strokes", re: /Give strokes|needs? strokes/i },
  { key: "settle", re: /Settle it|disputed/i },
  { key: "guests", re: /Check in guests/i },
  { key: "lineup", re: /lineup/i },
  { key: "entries", re: /entries|registration/i },
  { key: "wait", re: /tees off|Upcoming|nothing to do until|nothing is waiting|is being played/i },
];

export function jobOf(text: string): JobKey | null {
  for (const j of JOBS) if (j.re.test(text)) return j.key;
  return null;
}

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
  /** The status card's words WITHOUT its lock summary ("Open: late entries on the tee sheet" is a lock, not a job). */
  card: JobKey | null;
  cardText: string;
  primaries: Array<{ key: JobKey; name: string }>;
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
  await expect(page.getByRole("region", { name: "What's next" }).or(page.getByRole("heading", { level: 1 })).first()).toBeVisible();

  const at = (await page.locator(".sh-rail").isVisible()) ? IN_RAIL : IN_STEPPER;
  const nowStop = page.locator(at.now);
  const hasNow = (await nowStop.count()) > 0;
  const focus = squash(await txt(page.locator(".ls .ls-focus")));
  const trackNowText = hasNow ? focus || squash(await txt(nowStop)) : "";

  // What's next: every line that names THIS event.
  const next = page.getByRole("region", { name: "What's next" });
  const rows = next.locator("[data-job]").filter({ hasText: eventName });
  const nextLines: Read["nextLines"] = [];
  for (let i = 0; i < (await rows.count()); i += 1) {
    const text = squash(await txt(rows.nth(i)));
    nextLines.push({ key: jobOf(text), text });
  }

  const card = page.locator(".card").filter({ has: page.locator(".card-kicker", { hasText: "Tournament status" }) }).first();
  const headText = squash(await txt(page.locator("h1.page-title")));
  // The card's own words, the lock summary (the span holding the lock icon) hidden while they are read, then put back.
  const cardText =
    (await card.count()) > 0
      ? squash(
          await card
            .first()
            .evaluate(
              (el) => {
                const hidden: Array<{ e: HTMLElement; d: string }> = [];
                el.querySelectorAll("span").forEach((sp) => {
                  if (sp.querySelector('use[href$="lock-simple"]')) hidden.push({ e: sp as HTMLElement, d: (sp as HTMLElement).style.display });
                });
                hidden.forEach((h) => (h.e.style.display = "none"));
                const t = (el as HTMLElement).innerText;
                hidden.forEach((h) => (h.e.style.display = h.d));
                return t;
              },
              undefined,
              { timeout: 3000 },
            )
            .catch(() => ""),
        )
      : "";

  // Every visible primary control that names a job.
  const controls = page.locator(".btn-primary, .ls-press a, .ls-press button");
  const primaries: Read["primaries"] = [];
  for (let i = 0; i < (await controls.count()); i += 1) {
    const c = controls.nth(i);
    if (!(await c.isVisible())) continue;
    const name = squash(await txt(c));
    const key = jobOf(name);
    if (key) primaries.push({ key, name });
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
    card: jobOf(cardText),
    cardText,
    primaries,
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

  // ONE ANSWER: the track's Now, the home's head (where it names a job), the status card, the primary button.
  // What's next is NOT one of the open event's surfaces: it lists the OTHER events (this one is filtered out since #954), so a
  // line there for this event is itself a finding, and counting its absence as "none" would swallow every real disagreement.
  const named = new Map<string, JobKey | null>();
  named.set(`track Now ("${r.trackNowText}")`, r.hasNow ? r.trackNow : "none");
  if (r.head !== null) named.set(`home head ("${r.headText}")`, r.head);
  named.set(`status card ("${r.cardText.slice(0, 140)}")`, r.card ?? "none");
  for (const [who, key] of named) if (key === null) say(`${who} names no job in the table`);
  const keys = new Set([...named.values()].filter((k): k is JobKey => k !== null));
  if (r.nextLines.length > 0) say(`What's next lists the open event (by design it has no line for it): ${r.nextLines.map((l) => `"${l.text}"`).join(" | ")}`);
  if (keys.size > 1) say(`the surfaces name different jobs: ${[...named].map(([w, k]) => `${w} = ${k}`).join(" | ")}`);
  if (keys.size === 1 && !expected.includes([...keys][0])) say(`they agree on "${[...keys][0]}" but the order of the sequence wants ${expected.join(" or ")}`);

  // The primary button: exactly one carries the job's words; none while the job is a wait or nothing.
  const job = keys.size === 1 ? [...keys][0] : expected[0];
  const mine = r.primaries.filter((p) => p.key === job);
  if (job === "wait" || job === "none") {
    if (r.primaries.length > 0) say(`a primary button while the job is "${job}": ${r.primaries.map((p) => p.name).join(", ")}`);
  } else if (mine.length !== 1) {
    say(`${mine.length} primary controls carry the job "${job}" (${mine.map((p) => p.name).join(" | ") || "none"}); there must be exactly one`);
  }
  const others = r.primaries.filter((p) => p.key !== job && job !== "none");
  if (others.length > 0) say(`a primary control names another job: ${others.map((p) => `${p.name} (${p.key})`).join(", ")}`);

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
