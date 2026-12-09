import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";
import { clubToday } from "../src/lib/domain/club-clock";
import { addDays } from "../src/lib/domain/round-dates";

/**
 * ONE ANSWER, AT EVERY STATE OF AN EVENT (Ajay, 6 Dec 2026: "why I have to find these issues when I have an expert team?").
 *
 * WRITTEN FROM THE DECIDED SEQUENCE AND AJAY'S ACCEPTANCE, NOT FROM THE BUILD. The pure half is
 * `one-answer-in-every-state.test.ts` (cells over `eventNext`); this is the half a person sees: the redesigned
 * dashboard (`/dashboard?stepper=1&build=1`) as the secretary, at six states of one medal —
 *
 *   S1 set up        entries open, closing in the future
 *   S2 ready         entries closed, the draw saved, nothing published
 *   S3 upcoming      published, the round's day six days ahead in the CLUB's zone
 *   S4 live          the round's day today: 2 of 8 cards in, then all 8 in
 *   S5 round closed  play over, results not final
 *   S6 final         (a) a prize offered, not awarded  (b) the prize awarded
 *
 * and at each one the same four things must name ONE next job: the track's Now stop, What's next's line for this event,
 * the status card, and the primary button. Beside that:
 *
 *   - the count says "of N" with N the required stops DRAWN in its group, optional stops counted apart;
 *   - no stop reads "To do" under a lock (from S3 on Flights is fixed), and a skipped optional stop reads "Not used";
 *   - a final event has no open stop;
 *   - Upcoming shows no "Live" and no "Suspend play" before the club's day.
 *
 * HOW A JOB IS NAMED. Words change under the redesign ("Launch tournament" becomes "Publish to players"), so each surface's
 * text is put through ONE table, `JOBS`, below: the same job is the same key. A surface whose text names no job in the table
 * is a finding too (the table is the oracle; extend it, never loosen a check). The expected job at each state is written down
 * from the decided order (Tee times & draw before Publish; Upcoming until the day; Make results final then Winners & money).
 *
 * KNOWN RED ON TODAY'S MAIN (452ddac89). Ajay's two screens show it: What's next lists Launch AND "Publish the tee sheet"
 * (S2), "3 of 4 done" over six drawn stops, Flights "To do" after the launch, "Live" and "Suspend play" a week early,
 * "Nothing is waiting on you" beside "Now: Round 1". So the walk carries `KNOWN_RED`: only the collected one-answer FINDINGS are the
 * expected red (a crash, a missing element, a fixture failure or a page error still FAILS the test), and once the navigation slices
 * leave no findings the test goes RED, the cue to delete `KNOWN_RED`. It expires on `KNOWN_RED_UNTIL`. It is not in
 * `e2e/quarantine.json`: that list is for tests wrong about THEMSELVES, and this one is right about the app.
 *
 * Every finding of the whole walk is collected and asserted at the end, so one red run names every state's disagreement.
 * Fixtures: `zz-status-oneanswer-<size>`, invented names, `@example.invalid`, removed in a `finally`. The club's zone is
 * `E2E_TZ`, so the day is the club's, not the server's.
 */

/**
 * KNOWN RED on main 452ddac89. Delete this constant (and the branch at the end of the test) when the navigation slices
 * (event-next, track, home, publish, finish) merge. It stops counting on KNOWN_RED_UNTIL, so a stale expected-red cannot hide a regression.
 */
const KNOWN_RED = true;
const KNOWN_RED_UNTIL = "2026-12-20";

const ZONE = process.env.E2E_TZ || "America/New_York";

type JobKey = "entries" | "strokes" | "settle" | "guests" | "lineup" | "draw" | "publish" | "wait" | "score" | "close" | "final" | "award" | "none";

/** Words to a job, most specific first. The ONE table every surface goes through. COUPLING: it must equal `ACT_WORDS` of `event-next.ts` once S1 merges (a unit test then checks each act word maps to its key). */
const JOBS: Array<{ key: JobKey; re: RegExp }> = [
  { key: "final", re: /Make results final/i },
  { key: "award", re: /Award prizes|Winners (&|and) money/i },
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

function jobOf(text: string): JobKey | null {
  for (const j of JOBS) if (j.re.test(text)) return j.key;
  return null;
}

const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** Text of the first match, or "" if it is gone: a re-render between count() and the read must not wait out the test (it hung 7 minutes). */
const txt = (l: Locator) => l.first().textContent({ timeout: 3000 }).catch(() => "");

interface Read {
  trackNow: JobKey | null;
  trackNowText: string;
  nextLines: Array<{ key: JobKey | null; text: string }>;
  card: JobKey | null;
  cardText: string;
  primaries: Array<{ key: JobKey; name: string }>;
  count: { text: string; of: number | null; drawn: number; optionalDrawn: number; optionalFigure: number | null };
  stops: Array<{ label: string; state: string; word: string }>;
  hasNow: boolean;
}

const stopsOf = async (page: Page) => {
  const rows = page.locator(".ls-track .ls-stop");
  const n = await rows.count();
  const out: Read["stops"] = [];
  for (let i = 0; i < n; i += 1) {
    const r = rows.nth(i);
    out.push({
      label: squash(await txt(r.locator(".ls-stop-label"))),
      state: (await r.getAttribute("data-state")) ?? "",
      word: squash(await txt(r.locator(".ls-stop-word"))),
    });
  }
  return out;
};

/** What the four surfaces say now. Waits for the page to have drawn first, so an absence is an absence. */
async function read(page: Page, eventName: string): Promise<Read> {
  await page.goto("/dashboard?stepper=1&build=1");
  const track = page.getByRole("region", { name: "Where this tournament is" });
  await expect(track, "the track is not drawn").toBeVisible();
  await expect(page.getByRole("region", { name: "What's next" }).or(page.getByRole("heading", { level: 1 })).first()).toBeVisible();

  const nowStop = track.locator('[aria-current="step"]');
  const hasNow = (await nowStop.count()) > 0;
  const focus = squash(await txt(track.locator(".ls-focus")));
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
  const cardText = (await card.count()) > 0 ? squash(await txt(card)) : "";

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
  const title = squash(await txt(track.locator(".ls-title")));
  const m = title.match(/(\d+) of (\d+) done(?:\s*·\s*(\d+) optional)?/i);
  const group = title.split("·")[0].trim();
  const phase = track.locator(".ls-phase").filter({ has: page.locator(".ls-phase-title", { hasText: group }) }).first();
  let drawn = 0;
  let optionalDrawn = 0;
  if (group && (await phase.count()) > 0) {
    const inPhase = phase.locator(".ls-stop");
    drawn = await inPhase.count();
    for (let i = 0; i < drawn; i += 1) {
      if (/Optional|Not used/i.test(squash(await txt(inPhase.nth(i))))) optionalDrawn += 1;
    }
  }

  return {
    trackNow: hasNow ? jobOf(trackNowText) : null,
    trackNowText,
    nextLines,
    card: jobOf(cardText),
    cardText,
    primaries,
    count: { text: title, of: m ? Number(m[2]) : null, drawn, optionalDrawn, optionalFigure: m?.[3] ? Number(m[3]) : null },
    stops: await stopsOf(page),
    hasNow,
  };
}

test("one answer at every state: set up, ready, upcoming, live, round closed, final", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  const findings: string[] = [];
  let statesRead = 0;
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "oneanswer",
    event: { dates: "A medal", startOn: addDays(today, 6), endOn: addDays(today, 6), regDeadline: addDays(today, 3) },
    rounds: [{ type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, 6) }],
    players: 8,
  });
  const [r1] = f.stageIds;
  const eventName = `${f.mark} event`;
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const prize = await prisma.prize.create({ data: { eventId: f.eventId, position: 0, category: "zz Winner", detail: "", amount: 40 } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);

    /** One state: read the four surfaces, hold them to one answer and to the rest. */
    const check = async (state: string, expected: JobKey[], extra?: (r: Read) => void) => {
      const r = await read(page, eventName);
      statesRead += 1;
      const say = (s: string) => findings.push(`${state}: ${s}`);

      // ONE ANSWER: the track's Now, What's next for this event, the status card, the primary button.
      const named = new Map<string, JobKey | null>();
      named.set(`track Now ("${r.trackNowText}")`, r.hasNow ? r.trackNow : "none");
      const nextKeys = new Set(r.nextLines.map((l) => l.key));
      if (r.nextLines.length === 0) named.set("What's next (no line for this event)", "none");
      for (const l of r.nextLines) named.set(`What's next ("${l.text}")`, l.key);
      named.set(`status card ("${r.cardText.slice(0, 140)}")`, r.card ?? "none");
      for (const [who, key] of named) if (key === null) say(`${who} names no job in the table`);
      const keys = new Set([...named.values()].filter((k): k is JobKey => k !== null));
      if (r.nextLines.length > 1 && nextKeys.size > 1) say(`What's next gives this event ${r.nextLines.length} lines naming different jobs`);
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
      extra?.(r);
    };

    const lockedWords = (state: string) => (r: Read) => {
      for (const s of r.stops) {
        if (/Flights|Prizes/i.test(s.label) && /To do/i.test(s.word)) findings.push(`${state}: "${s.label}" reads "To do" under a lock`);
      }
      const flights = r.stops.find((s) => /Flights/i.test(s.label));
      if (flights && !/Not used|\d+ flight/i.test(flights.word)) findings.push(`${state}: Flights is skipped and reads "${flights.word}", not "Not used"`);
    };

    // S1 SET UP: entries open, closing in the future. The job is Entries (or waiting for the closing date).
    await check("S1 set up", ["entries", "wait"]);

    // S2 READY: entries closed, the draw saved, nothing published. The one job is Publish.
    await prisma.event.update({ where: { id: f.eventId }, data: { regDeadline: addDays(today, -1) } });
    await prisma.stage.update({
      where: { id: r1 },
      data: {
        teeSheet: JSON.stringify({
          savedAt: new Date().toISOString(),
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: f.playerIds.slice(0, 4) },
            { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: f.playerIds.slice(4, 8) },
          ],
        }),
      },
    });
    await check("S2 ready", ["publish"], (r) => {
      const order = r.stops.map((s) => s.label);
      const at = (re: RegExp) => order.findIndex((l) => re.test(l));
      if (at(/Tee times|draw|Tee sheet/i) >= 0 && at(/Publish|Launch/i) >= 0 && at(/Tee times|draw|Tee sheet/i) > at(/Publish|Launch/i)) {
        findings.push(`S2 ready: the draw (${order[at(/Tee times|draw|Tee sheet/i)]}) comes after Publish (${order[at(/Publish|Launch/i)]}): ${order.join(" > ")}`);
      }
    });

    // S3 UPCOMING: published, six days before the round, in the club's zone.
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    await prisma.stage.update({ where: { id: r1 }, data: { teeSheetPublished: true } });
    await check("S3 upcoming", ["wait"], (r) => {
      lockedWords("S3 upcoming")(r);
      const shown = `${r.trackNowText} ${r.cardText}`;
      if (/\bLive\b/.test(shown)) findings.push(`S3 upcoming: "Live" is said six days before the round: "${shown.slice(0, 160)}"`);
    });
    await expect(page.getByRole("region", { name: "Where this tournament is" })).toBeVisible();
    const suspend = await page.getByRole("button", { name: /Suspend play/i }).count();
    if (suspend > 0) findings.push("S3 upcoming: Suspend play is offered before the club's day");
    const liveWord = await page.locator(".tag, .ls-chip, .ls-kick, .ls-title, .ls-focus").filter({ hasText: /^\s*Live\b/i }).count();
    if (liveWord > 0) findings.push(`S3 upcoming: ${liveWord} chip(s) read "Live" before the club's day`);

    // S4 LIVE: the round's day is today, 2 of 8 cards in; then every card in.
    await prisma.stage.update({ where: { id: r1 }, data: { playedOn: today } });
    const card18 = (playerId: string) =>
      prisma.scorecard.create({
        data: {
          eventId: f.eventId, stageId: r1, playerId, strokes: JSON.stringify(new Array(18).fill(4)),
          status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
        },
      });
    for (const id of f.playerIds.slice(0, 2)) await card18(id);
    await check("S4 live (2 of 8 cards in)", ["score"], lockedWords("S4 live"));
    for (const id of f.playerIds.slice(2)) await card18(id);
    await check("S4 live (every card in)", ["close"], lockedWords("S4 live, every card in"));

    // S5 ROUND CLOSED: play over, results not final.
    await prisma.stage.update({ where: { id: r1 }, data: { closedAt: new Date() } });
    await check("S5 round closed", ["final"], lockedWords("S5 round closed"));

    // S6a FINAL, a prize offered and not awarded: the one open stop is Winners & money.
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "completed", completedAt: new Date() } });
    await check("S6a final, prize not awarded", ["award"], (r) => {
      lockedWords("S6a final")(r);
      const order = r.stops.map((s) => s.label);
      const final = order.findIndex((l) => /Results|final/i.test(l));
      const winners = order.findIndex((l) => /Winners/i.test(l));
      if (final >= 0 && winners >= 0 && winners < final) findings.push(`S6a final: Winners & money is before Results: ${order.join(" > ")}`);
    });

    // S6b FINAL, the prize awarded: no open stop anywhere.
    await prisma.prize.update({ where: { id: prize.id }, data: { winnerId: f.playerIds[0] } });
    await check("S6b final, prize awarded", ["none"], (r) => {
      lockedWords("S6b final")(r);
      const open = r.stops.filter((s) => ["now", "todo", "held"].includes(s.state));
      if (open.length > 0) findings.push(`S6b final: a final event has ${open.length} open stop(s): ${open.map((s) => `${s.label} (${s.word})`).join(", ")}`);
      if (r.hasNow) findings.push("S6b final: a stop is still marked Now on a final event");
    });

    expect(errors).toEqual([]);
    // The walk REACHED the last state: S1, S2, S3, S4 x2, S5, S6a, S6b. A short walk cannot pass.
    expect(statesRead, "the walk stopped before S6b").toBe(8);
    const report = `the four surfaces disagree, or a rule of the sequence is broken:\n${findings.join("\n")}`;
    if (KNOWN_RED && clubToday(ZONE) <= KNOWN_RED_UNTIL) {
      expect(findings.length, "NO findings: the navigation slices have landed. Delete KNOWN_RED and this branch (docs/testing.md, known-red specs).").toBeGreaterThan(0);
      console.log(`[known red] ${findings.length} findings:\n${report}`);
    } else {
      expect(findings, report).toEqual([]);
    }
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});
