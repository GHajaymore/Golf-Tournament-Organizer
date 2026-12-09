import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, prisma } from "./status-fixture";
import { ZONE, read, judge, judgeLocked, type JobKey, type Read } from "./one-answer";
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
 * and at each one these must name ONE next job: the track's Now stop, the home's head (where it names a job), the status
 * card, and the primary button. What's next is not one of them: it lists the OTHER events (the open one is filtered out
 * since #954), so a line there for this event is a finding. Beside that:
 *
 *   - the count says "of N" with N the required stops DRAWN in its group, optional stops counted apart;
 *   - no stop reads "To do" under a lock (from S3 on Flights is fixed), and a skipped optional stop reads "Not used";
 *   - a final event has no open stop;
 *   - Upcoming shows no "Live" and no "Suspend play" before the club's day.
 *
 * HOW A JOB IS NAMED. Words change under the redesign ("Launch tournament" becomes "Publish to players"), so each surface's
 * text is put through ONE table, `JOBS`, in `e2e/one-answer.ts` (shared with `one-answer-families.spec.ts`): the same job is the same key. A surface whose text names no job in the table
 * is a finding too (the table is the oracle; extend it, never loosen a check). The expected job at each state is written down
 * from the decided order (Tee times & draw before Publish; Upcoming until the day; Make results final then Winners & money).
 *
 * KNOWN RED ON MAIN (read 9 Dec 2026, 439e0bf1c). Ajay's two screens show it: What's next lists Launch AND "Publish the tee sheet"
 * (S2), "3 of 4 done" over six drawn stops, Flights "To do" after the launch, "Live" and "Suspend play" a week early,
 * "Nothing is waiting on you" beside "Now: Round 1". So the walk carries `KNOWN_RED`: only the collected one-answer FINDINGS are the
 * expected red (a crash, a missing element, a fixture failure or a page error still FAILS the test), and once #1692 slice B (the screen
 * words) and the navigation slices leave no findings the test goes RED, the cue to delete `KNOWN_RED`. It expires on `KNOWN_RED_UNTIL`. It is not in
 * `e2e/quarantine.json`: that list is for tests wrong about THEMSELVES, and this one is right about the app.
 *
 * Every finding of the whole walk is collected and asserted at the end, so one red run names every state's disagreement.
 * Fixtures: `zz-status-oneanswer-<size>`, invented names, `@example.invalid`, removed in a `finally`. The club's zone is
 * `E2E_TZ`, so the day is the club's, not the server's.
 */

/**
 * KNOWN RED on main 439e0bf1c. Delete this constant (and the branch at the end of the test) when #1692 slice B and the navigation
 * slices (event-next, track, home, publish, finish) merge. On KNOWN_RED_UNTIL the red must be the APP's: the oracle cannot make a
 * finding of its own (What's next is not counted for the open event, the card is read without its lock summary, a consistent read
 * is one the app can produce). If the slices are late, extend the date with an owner; never delete the check. It stops counting on KNOWN_RED_UNTIL, so a stale expected-red cannot hide a regression.
 */
const KNOWN_RED = true;
const KNOWN_RED_UNTIL = "2026-12-20";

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

    const check = async (state: string, expected: JobKey[], extra?: (r: Read) => void) => {
      const r = await read(page, eventName);
      statesRead += 1;
      findings.push(...judge(r, state, expected));
      extra?.(r);
    };

    const lockedWords = (state: string) => (r: Read) => findings.push(...judgeLocked(r, state));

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
      if (/\bLive\b/i.test(shown)) findings.push(`S3 upcoming: "Live" is said six days before the round: "${shown.slice(0, 160)}"`);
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
      expect(findings.length, "NO findings: #1692 slice B and the navigation slices have landed. Delete KNOWN_RED and this branch (docs/testing.md, known-red specs).").toBeGreaterThan(0);
      console.log(`[known red] ${findings.length} findings:\n${report}`);
    } else {
      expect(findings, report).toEqual([]);
    }
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});
