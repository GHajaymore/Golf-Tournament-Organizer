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
 * dashboard (`/dashboard?stepper=1&build=1`) as the secretary, at eight states of one medal —
 *
 *   S1 set up        entries open, closing in the future
 *   S1b no sheet     entries closed, no tee sheet saved: a sheet nobody made holds nothing, so the job is Publish
 *   S2 ready         entries closed, the draw saved, nothing published
 *   S3 upcoming      published, the round's day six days ahead in the CLUB's zone
 *   S4 live          the round's day today: 2 of 8 cards in, then all 8 in
 *   S4b suspended    play suspended with 2 of 8 cards in: Resume play is the one filled press, and score entry is outlined
 *   S5 round closed  play over, results not final
 *   S6 final         (a) a prize offered, not awarded  (b) the prize awarded
 *
 * and at each one these must name ONE next job: the job said in Home's card under the track's Now stop, the home's head (where
 * it names a job), the Dock's line (where it says anything), and the filled press (K7, H2: they were the track's Now line, the
 * status card and its button; `one-answer.ts` says where each went). What's next is not one of them: it lists the OTHER events (the open one is filtered out
 * since #954), so a line there for this event is a finding. Beside that:
 *
 *   - the count says "of N" with N the required stops DRAWN in its group, optional stops counted apart;
 *   - no stop reads "To do" under a lock (from S3 on Flights is fixed), and a skipped optional stop reads "Not used";
 *   - a final event has no open stop;
 *   - Upcoming shows no "Live" and no "Suspend play" before the club's day.
 *
 * HOW A JOB IS NAMED. Words change under the redesign, so each surface's
 * text is put through ONE table, `JOBS`, in `e2e/one-answer.ts` (shared with `one-answer-families.spec.ts`): the same job is the same key. A surface whose text names no job in the table
 * is a finding too (the table is the oracle; extend it, never loosen a check). The expected job at each state is written down
 * from the decided order (Tee times & draw before Publish; Upcoming until the day; Make results final then Winners & money).
 *
 * Every finding of the whole walk is collected and asserted at the end, so one red run names every state's disagreement.
 * Fixtures: `zz-status-oneanswer-<size>`, invented names, `@example.invalid`, removed in a `finally`. The club's zone is
 * `E2E_TZ`, so the day is the club's, not the server's.
 */

test("one answer at every state: set up, ready, upcoming, live, round closed, final", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  const findings: string[] = [];
  let statesRead = 0;
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "oneanswer",
    event: { dates: "A medal", startOn: addDays(today, 6), endOn: addDays(today, 6), regDeadline: addDays(today, 3), registrationOpen: true },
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

    // S1b: the closing day gone by and no tee sheet saved. A sheet nobody made holds nothing (the Golf Product Lead, 10 Dec: A4 for
    // Tee times & draw), so the draw stop reads Done and the one job is Publish. `READY_NO_TEE_TIMES` is the same state in the unit sweep.
    await prisma.event.update({ where: { id: f.eventId }, data: { regDeadline: addDays(today, -1) } });
    await check("S1b set up, entries closed, no tee sheet", ["publish"]);

    // S2 READY: the draw saved too, nothing published. The one job is still Publish.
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
    // The track is drawn: the stepper's on a phone, the rail's on a computer (its frame hides the stepper on the new Home).
    await expect(page.locator(".ls:visible, .sh-rail:visible").first()).toBeVisible();
    const suspend = await page.getByRole("button", { name: /Suspend play/i }).count();
    if (suspend > 0) findings.push("S3 upcoming: Suspend play is offered before the club's day");
    // An absence counts only where the places it could stand in are drawn: on the new Home (K7, H2) the phase is the band's chip
    // and the job is Home's card (they were the status card's tag and the stepper's Now box, which are not drawn there).
    await expect(page.locator("main [data-home-phase]")).toBeVisible();
    await expect(page.locator("main #home-job")).toBeVisible();
    const liveWord = await page.locator(".tag, .ls-chip, .ls-title, .sh-rail .sh-group, main [data-home-phase], main [data-home-kicker], main #home-job").filter({ hasText: /^\s*Live\b/i }).count();
    if (liveWord > 0) findings.push(`S3 upcoming: ${liveWord} chip(s) read "Live" before the club's day`);

    // S4 LIVE: the round's day is today, 2 of 8 cards in; then every card in.
    await prisma.stage.update({ where: { id: r1 }, data: { playedOn: clubToday(ZONE) } });
    const card18 = (playerId: string) =>
      prisma.scorecard.create({
        data: {
          eventId: f.eventId, stageId: r1, playerId, strokes: JSON.stringify(new Array(18).fill(4)),
          status: "approved", certifiedBy: "zz", certifiedAt: new Date(), approvedBy: "zz", approvedAt: new Date(),
        },
      });
    for (const id of f.playerIds.slice(0, 2)) await card18(id);
    await check("S4 live (2 of 8 cards in)", ["score"], lockedWords("S4 live"));
    // S4b SUSPENDED on the round's own day (Rule 5.7): the next thing to do is Resume play, the one filled press on the page. The way in
    // to scoring stays in the Dock, outlined. Put back at once: the rest of the walk is the day going on.
    await prisma.event.update({ where: { id: f.eventId }, data: { playSuspendedAt: new Date(), playSuspendedNote: "" } });
    await check("S4b suspended (2 of 8 cards in)", ["resume"], (r) => {
      lockedWords("S4b suspended")(r);
      if (!r.second.some((w) => /Open score entry/i.test(w))) findings.push(`S4b suspended: the Dock does not offer score entry outlined: ${[...r.second, ...r.filled.map((w) => `${w} (filled)`)].join(" | ") || "nothing in it"}`);
    });
    await prisma.event.update({ where: { id: f.eventId }, data: { playSuspendedAt: null, playSuspendedNote: "" } });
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
    // The walk REACHED the last state: S1, S1b, S2, S3, S4 x2, S4b, S5, S6a, S6b. A short walk cannot pass.
    expect(statesRead, "the walk stopped before S6b").toBe(10);
    const report = `the four surfaces disagree, or a rule of the sequence is broken:\n${findings.join("\n")}`;
    expect(findings, report).toEqual([]);
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});
