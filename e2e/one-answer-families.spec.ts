import type { Page } from "@playwright/test";
import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { statusFixture, cardsIn, prisma, type StatusFixture } from "./status-fixture";
import { ZONE, read, judge, judgeLocked, judgeFinal, squash, type JobKey, type Read } from "./one-answer";
import { clubToday } from "../src/lib/domain/club-clock";
import { addDays } from "../src/lib/domain/round-dates";

/**
 * ONE ANSWER IN A KNOCKOUT, A CLUB LEAGUE AND A TEAM CUP (Ajay, 6 Dec 2026; the Golf Product Lead's item 3, 9 Dec).
 *
 * `one-answer-every-state.spec.ts` walks ONE medal; the other three families were checked only by the unit sweep. Ajay's
 * acceptance is that the track's Now, What's next for the event, the status card and the primary button name the SAME job at
 * every state, and that the count and the words are the family's own. This walks the redesigned dashboard
 * (`/dashboard?stepper=1&build=1`) as the secretary, in each family, through set up, ready, upcoming, live, closed and final:
 *
 *   knockout   eight players, a straight draw: set up (entries open, then shut by hand), ready, upcoming, two quarter-finals in, the Final decided, completed
 *   league     three weeks, opt-out: ... week 1 under way (2 of 6 cards, then all in), week 1 closed between weeks, the season closed, completed
 *   team cup   two Team Sessions, two teams: ... a match under way, every match of session 1 finished, both sessions closed (4 results not signed off, then signed off), completed
 *
 * THE FAMILY'S WORDS: a league closes a "Week", a cup a "Session", a medal or a knockout a "Round". Any "Close <word> N" said by any
 * surface in a family must use that family's word. No stop reads "To do" under a lock; a final event has no open stop.
 *
 * It shares the table, the read and the judge with the medal's spec (`e2e/one-answer.ts`): ONE table, no second copy. The expected
 * job at each state is written from the decided order, and where the sequence leaves a choice (a club with no tee sheet, a cup with
 * no lineup yet) the list names the choices; the agreement of the four surfaces is the claim and is never loosened.
 *
 * THE CONTROL: the last test swaps one surface's text in a Read (no browser, no fixture) and requires the judge to name it, and
 * requires a consistent Read to pass, so the judge cannot go quiet unseen.
 *
 * Fixtures: `zz-status-oneanswer<family>-<size>`, invented names, `@example.invalid`, removed in a `finally`. The club's zone is
 * `E2E_TZ`, so the day is the club's, not the server's. Added spec time: about 3 minutes in the full tier (three walks of 7-8 reads).
 */

/** Every "Close <word> N" any surface says must use the family's word. */
function wordFindings(r: Read, state: string, word: "Round" | "Week" | "Session"): string[] {
  const said = [r.trackNowText, r.cardText, ...r.nextLines.map((l) => l.text), ...r.primaries.map((p) => p.name)];
  const out: string[] = [];
  for (const t of said) {
    const m = t.match(/Close (Round|Week|Session) \d+/i);
    if (m && m[1].toLowerCase() !== word.toLowerCase()) out.push(`${state}: a ${word.toLowerCase()} family says "${m[0]}" (it must say "Close ${word}")`);
  }
  return out;
}

/**
 * The close button must say the family's own word and number 1. A MISSING button is not a word finding: the caller asserts that
 * one exists first (a hard failure). A button that says another word, or no word, is a finding collected with the rest.
 */
function closeButtonFindings(r: Read, state: string, word: "Round" | "Week" | "Session"): string[] {
  const names = r.primaries.map((p) => p.name);
  if (names.some((n) => new RegExp(`Close ${word} 1`, "i").test(n))) return [];
  return [`${state}: the ${word.toLowerCase()} family's close button does not say "Close ${word} 1": ${names.join(" | ")}`];
}

/**
 * Results nobody has signed off hold the finish, so the organizer is told of them while they wait, and not once they are signed off.
 * Agreeing on the job is not enough: a card that drew a plain "Make results final" would agree and not say why not. On the new Home
 * (K7, H2) the reason is said ONCE, in the job card, under the act it refuses; the Dock's line, where it says anything, must not
 * disagree. (It was said on both the track's Now and the status card.)
 */
function signOffFindings(r: Read, state: string, waiting: boolean): string[] {
  const out: string[] = [];
  for (const [who, said] of [["job card", r.trackNowText], ["Dock's line", r.cardText]] as const) {
    // The Dock says a line only in place of a press or beside one: a Dock with no line says nothing either way.
    if (who === "Dock's line" && said === "") continue;
    if (/waiting to be signed off/i.test(said) === waiting) continue;
    out.push(`${state}: the ${who} ${waiting ? "does not say the results still to be signed off" : "still asks for results to be signed off"} ("${said.slice(0, 200)}")`);
  }
  return out;
}

function sheet(ids: string[]) {
  return JSON.stringify({
    savedAt: new Date().toISOString(),
    startType: "tee",
    groups: [
      { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: ids.slice(0, Math.ceil(ids.length / 2)) },
      { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: ids.slice(Math.ceil(ids.length / 2)) },
    ],
  });
}

/** The walk's bookkeeping, one per family. */
function walker(page: Page, f: StatusFixture, word: "Round" | "Week" | "Session") {
  const findings: string[] = [];
  let reads = 0;
  const eventName = `${f.mark} event`;
  return {
    findings,
    reads: () => reads,
    /** Read the four surfaces, judge them, then any family-specific judgement. */
    async at(state: string, expected: JobKey[], opts: { locked?: boolean; final?: boolean } = {}) {
      const r = await read(page, eventName);
      reads += 1;
      findings.push(...judge(r, state, expected), ...wordFindings(r, state, word));
      if (opts.locked) findings.push(...judgeLocked(r, state));
      if (opts.final) findings.push(...judgeFinal(r, state));
      return r;
    },
    /** The ending every walk shares: the whole walk happened, then the findings are asserted. */
    verdict(errors: string[], want: number, family: string) {
      expect(errors).toEqual([]);
      expect(reads, `the ${family} walk stopped early`).toBe(want);
      const report = `the four surfaces disagree in the ${family}, or a rule of the sequence is broken:\n${findings.join("\n")}`;
      expect(findings, report).toEqual([]);
    },
  };
}

test("one answer in a knockout: set up, ready, upcoming, live, the Final decided, final", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(480_000);
  const errors: string[] = [];
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "oneanswerko",
    players: 8,
    event: {
      dates: "Club knockout", startOn: addDays(today, 6), endOn: addDays(today, 6), regDeadline: addDays(today, 3), registrationOpen: true,
      shape: "knockout", qualifyMode: "overall", qualifyOverall: 8, bracketMode: "single",
    },
    rounds: [{ type: "Bracket Stage", format: "Match Play", scoringBasis: "gross" }],
  });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    const w = walker(page, f, "Round");
    const [p1, p2, p3, p4] = f.playerIds;
    const win = (key: string, winnerId: string, result: string) => prisma.bracketWinner.create({ data: { eventId: f.eventId, key, winnerId, result } });

    await w.at("knockout S1 set up", ["entries", "wait", "publish"]);
    // S1b: entries shut by hand while their closing day is still ahead, and no draw made. A draw nobody made holds nothing, so it is Publish.
    await prisma.event.update({ where: { id: f.eventId }, data: { registrationOpen: false } });
    await w.at("knockout S1b set up, entries shut by hand, no draw", ["publish"]);
    // S2: entries closed by their own day.
    await prisma.event.update({ where: { id: f.eventId }, data: { registrationOpen: true, regDeadline: addDays(today, -1) } });
    await w.at("knockout S2 ready", ["publish", "draw"]);
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    await w.at("knockout S3 upcoming", ["wait", "none"], { locked: true });
    await prisma.event.update({ where: { id: f.eventId }, data: { startOn: clubToday(ZONE), endOn: clubToday(ZONE) } });
    await win("winners-0-0", p1, "3&2");
    await win("winners-0-1", p4, "1 up");
    await w.at("knockout S4 live (two quarter-finals in)", ["wait", "score", "none"], { locked: true });
    // Every tie decided down to the Final: no round is closed (nobody closes a Bracket Stage), the one job is Make results final.
    await win("winners-0-2", p3, "2&1");
    await win("winners-0-3", p2, "4&3");
    await win("winners-1-0", p1, "2 up");
    await win("winners-1-1", p2, "1 up");
    await win("winners-2-0", p1, "19th");
    await w.at("knockout S5 the Final decided", ["final"], { locked: true });
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "completed", completedAt: new Date() } });
    await w.at("knockout S6 final", ["none"], { locked: true, final: true });

    w.verdict(errors, 7, "knockout");
  } finally {
    await f.done();
  }
});

test("one answer in a club league: set up, ready, upcoming, a week live, a week closed, the season closed, final", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(480_000);
  const errors: string[] = [];
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "oneanswerlg",
    players: 6,
    event: { dates: "Autumn league", startOn: addDays(today, 6), endOn: addDays(today, 20), regDeadline: addDays(today, 3), registrationOpen: true, attendanceMode: "opt-out" },
    rounds: [
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, 6) },
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, 13) },
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: addDays(today, 20) },
    ],
  });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    const w = walker(page, f, "Week");
    const [wk1] = f.stageIds;

    await w.at("league S1 set up", ["entries", "wait", "publish"]);
    await prisma.event.update({ where: { id: f.eventId }, data: { regDeadline: addDays(today, -1) } });
    await prisma.stage.update({ where: { id: wk1 }, data: { teeSheet: sheet(f.playerIds) } });
    await w.at("league S2 ready", ["publish", "draw"]);
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    await prisma.stage.update({ where: { id: wk1 }, data: { teeSheetPublished: true } });
    await w.at("league S3 upcoming", ["wait"], { locked: true });
    await prisma.stage.update({ where: { id: wk1 }, data: { playedOn: clubToday(ZONE) } });
    await cardsIn(f, wk1, f.playerIds.slice(0, 2));
    await w.at("league S4 week 1 live (2 of 6 cards in)", ["score"], { locked: true });
    await cardsIn(f, wk1, f.playerIds.slice(2));
    const all = await w.at("league S4 week 1 live (every card in)", ["close"], { locked: true });
    // The button must exist (a hard failure if not); what it SAYS is a finding, collected with the rest.
    expect(all.primaries.some((p) => p.key === "close"), `the league has no Close button when every card is in: ${all.primaries.map((p) => p.name).join(" | ") || "no primary at all"}`).toBe(true);
    w.findings.push(...closeButtonFindings(all, "league S4 week 1 live (every card in)", "Week"));
    await prisma.stage.update({ where: { id: wk1 }, data: { closedAt: new Date() } });
    await w.at("league S5 week 1 closed, week 2 to come", ["wait"], { locked: true });
    // The season over: weeks 2 and 3 played and closed, results not final.
    for (const id of f.stageIds.slice(1)) {
      await prisma.stage.update({ where: { id }, data: { playedOn: addDays(today, -1) } });
      await cardsIn(f, id);
      await prisma.stage.update({ where: { id }, data: { closedAt: new Date() } });
    }
    await w.at("league S5 every week closed", ["final"], { locked: true });
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "completed", completedAt: new Date() } });
    await w.at("league S6 final", ["none"], { locked: true, final: true });

    w.verdict(errors, 8, "league");
  } finally {
    await f.done();
  }
});

test("one answer in a team cup: set up, ready, upcoming, a match live, a session ready to close, closed, final", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(480_000);
  const errors: string[] = [];
  const today = clubToday(ZONE);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "oneanswercup",
    players: 8,
    event: { dates: "Autumn cup", startOn: addDays(today, 6), endOn: addDays(today, 7), regDeadline: addDays(today, 3), registrationOpen: true, format: "match" },
    rounds: [
      { type: "Team Session", format: "Match Play", scoringBasis: "net", playedOn: addDays(today, 6) },
      { type: "Team Session", format: "Match Play", scoringBasis: "net", playedOn: addDays(today, 7) },
    ],
  });
  try {
    await prisma.organization.update({ where: { id: f.orgId }, data: { timeZone: ZONE } });
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);
    const w = walker(page, f, "Session");
    const [s1] = f.stageIds;
    const blues = await prisma.group.create({ data: { eventId: f.eventId, name: "zz Blues", position: 0 } });
    const whites = await prisma.group.create({ data: { eventId: f.eventId, name: "zz Whites", position: 1 } });
    await prisma.player.updateMany({ where: { id: { in: f.playerIds.slice(0, 4) } }, data: { groupId: blues.id } });
    await prisma.player.updateMany({ where: { id: { in: f.playerIds.slice(4) } }, data: { groupId: whites.id } });

    await w.at("cup S1 set up", ["entries", "wait", "publish", "lineup"]);
    await prisma.event.update({ where: { id: f.eventId }, data: { regDeadline: addDays(today, -1) } });
    await w.at("cup S2 ready", ["publish", "lineup", "draw"]);
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "live", launchedAt: new Date() } });
    await w.at("cup S3 upcoming", ["wait", "lineup"], { locked: true });
    // The club's day is asked again HERE: the walk is minutes long and may cross the club's midnight (CI went red at 00:00 New York, 19 Dec 2026).
    await prisma.stage.update({ where: { id: s1 }, data: { playedOn: clubToday(ZONE) } });
    const carrier = await prisma.group.create({ data: { eventId: f.eventId, stageId: s1, isCarrier: true, name: "Match Play — Round 1", position: 3 } });
    const single = (i: number, holes: Array<string | null>) =>
      prisma.match.create({
        data: { eventId: f.eventId, stageId: s1, groupId: carrier.id, round: 1, playerAId: f.playerIds[i], playerBId: f.playerIds[4 + i], holes: JSON.stringify(holes) },
      });
    await single(0, ["A", "H", "H", ...new Array(15).fill(null)]);
    await w.at("cup S4 live (one match under way)", ["score", "wait", "lineup"], { locked: true });
    // Every singles match of session 1 finished (Blues win each, 18 holes written): the session is ready to close, and it is a SESSION.
    await prisma.match.deleteMany({ where: { eventId: f.eventId, stageId: s1 } });
    for (let i = 0; i < 4; i += 1) await single(i, new Array(18).fill("A"));
    const done = await w.at("cup S4 live (session 1 finished)", ["close"], { locked: true });
    expect(done.primaries.some((p) => p.key === "close"), `the cup has no Close button when session 1 is finished: ${done.primaries.map((p) => p.name).join(" | ") || "no primary at all"}`).toBe(true);
    w.findings.push(...closeButtonFindings(done, "cup S4 live (session 1 finished)", "Session"));
    // Session 1's lineup announced, as the press that makes results final needs: results nobody was shown give the cup no points.
    await prisma.stage.update({ where: { id: s1 }, data: { lineupPublished: true } });
    await prisma.stage.updateMany({ where: { eventId: f.eventId }, data: { closedAt: new Date() } });
    // The four results are in and nobody has signed them off: the job is the finish, refused, and both surfaces say what holds it.
    const held = await w.at("cup S5 both sessions closed, 4 results not signed off", ["final"], { locked: true });
    w.findings.push(...signOffFindings(held, "cup S5 both sessions closed, 4 results not signed off", true));
    await prisma.match.updateMany({ where: { eventId: f.eventId, stageId: s1 }, data: { scoreStatus: "confirmed" } });
    const ready = await w.at("cup S5b both sessions closed, every result signed off", ["final"], { locked: true });
    w.findings.push(...signOffFindings(ready, "cup S5b both sessions closed, every result signed off", false));
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "completed", completedAt: new Date() } });
    await w.at("cup S6 final", ["none"], { locked: true, final: true });

    w.verdict(errors, 8, "team cup");
  } finally {
    await f.done();
  }
});

/** The CONTROL: no browser, no fixture. The judge must name a swapped surface, and must pass a consistent read. */
test("one answer control: a surface that names another job is a finding, and a consistent read is not", () => {
  const consistent = (): Read => ({
    trackNow: "final",
    trackNowText: "Make results final",
    nextLines: [], // the open event has NO line in What's next (filtered since #954): the state the app can produce
    headText: "zz event · Results final",
    head: null, // "Results final" is a phase word that names no job: the head joins the answer only where it does
    card: "final",
    cardText: "Only an Organizer can make results final.",
    primaries: [{ key: "final", name: "Make results final" }],
    unnamed: [],
    refused: false,
    waiting: false,
    filled: ["Make results final"],
    second: [],
    createDrawn: false,
    count: { text: "Finish · 0 of 1 done", of: 1, drawn: 1, optionalDrawn: 0, optionalFigure: null },
    stops: [{ label: "Results", state: "now", word: "Make results final" }],
    hasNow: true,
  });
  expect(judge(consistent(), "control consistent", ["final"]), "a consistent read produced findings: the judge is too strict").toEqual([]);

  const swapped = consistent();
  swapped.cardText = squash("Only an Organizer can  publish to players.");
  swapped.card = "publish";
  const f1 = judge(swapped, "control swapped", ["final"]);
  expect(f1.some((s) => /surfaces name different jobs/.test(s)), `swapping the Dock's line was not caught: ${f1.join(" | ") || "no findings"}`).toBe(true);
  // NO BUTTON REFUSES: a refused job drawn as a filled press is a finding; its way out, which names its room, is not.
  const refusedAct = consistent();
  refusedAct.refused = true;
  const f1b = judge(refusedAct, "control refused", ["final"]);
  expect(f1b.some((s) => /is refused and is still drawn as a filled press/.test(s)), `a refused act drawn as a press was not caught: ${f1b.join(" | ") || "no findings"}`).toBe(true);
  const wayOut = consistent();
  wayOut.refused = true;
  wayOut.primaries = [{ key: "score", name: "Open Score entry" }];
  wayOut.filled = ["Open Score entry"];
  expect(judge(wayOut, "control way out", ["final"]), "a refused job with its way out as the one filled press produced findings").toEqual([]);
  // A wait's way in is outlined: filled, it is a finding. And while Home draws the create, the job's press is the first outlined one.
  const urged = consistent();
  urged.waiting = true;
  urged.trackNow = "entries";
  urged.card = null;
  urged.cardText = "";
  urged.primaries = [{ key: "entries", name: "See entries" }];
  expect(judge(urged, "control wait", ["entries"]).some((s) => /a primary button while the job is "wait"/.test(s)), "a wait with a filled press was not caught").toBe(true);
  const besideCreate = consistent();
  besideCreate.primaries = [];
  besideCreate.filled = [];
  besideCreate.second = ["Make results final"];
  besideCreate.createDrawn = true;
  expect(judge(besideCreate, "control create", ["final"]), "the job's press outlined beside the create produced findings").toEqual([]);
  besideCreate.createDrawn = false;
  expect(judge(besideCreate, "control create", ["final"]).some((s) => /0 primary controls carry the job/.test(s)), "a job with no filled press and no create was not caught").toBe(true);

  // A FILLED PRESS THAT NAMES NO JOB is a finding, never dropped; the Dock's way out while the job is refused is not one, and a second is.
  const stray = consistent();
  stray.unnamed = ["Save these settings"];
  const f5 = judge(stray, "control unnamed", ["final"]);
  expect(f5.some((s) => /a filled press names no job in the table: "Save these settings"/.test(s)), `a filled press that names no job was not caught: ${f5.join(" | ") || "no findings"}`).toBe(true);
  const roomOut = consistent();
  roomOut.refused = true;
  roomOut.primaries = [];
  roomOut.filled = ["Open Event details"];
  roomOut.unnamed = ["Open Event details"];
  expect(judge(roomOut, "control way out by its room", ["final"]), "the Dock's way out produced findings").toEqual([]);
  roomOut.unnamed = ["Open Event details", "Open Event details"];
  expect(judge(roomOut, "control second way out", ["final"]).some((s) => /names no job in the table/.test(s)), "a second press with the way out's own words was not caught").toBe(true);
  roomOut.unnamed = ["Open Event details"];
  roomOut.primaries = [{ key: "score", name: "Open score entry" }];
  expect(judge(roomOut, "control way out and a job", ["final"]).some((s) => /more than one filled press while the job is refused/.test(s)), "a press that names another job beside the way out was not caught").toBe(true);
  // PLAY SUSPENDED: a wait by its kicker, with exactly one filled press, Resume play. None is a finding, and so is score entry filled beside it.
  const suspended = consistent();
  Object.assign(suspended, {
    trackNow: "resume", trackNowText: "Play is suspended in Round 1. Resume play when the course is ready", card: null, cardText: "", waiting: true,
    primaries: [{ key: "resume", name: "Resume play" }], filled: [], second: ["Open score entry"],
  } satisfies Partial<Read>);
  expect(judge(suspended, "control suspended", ["resume"]), "Resume play as the one filled press produced findings").toEqual([]);
  suspended.primaries = [];
  expect(judge(suspended, "control suspended", ["resume"]).some((s) => /0 primary controls carry the job "resume"/.test(s)), "suspended with no Resume play was not caught").toBe(true);
  suspended.primaries = [{ key: "resume", name: "Resume play" }, { key: "score", name: "Open score entry" }];
  expect(judge(suspended, "control suspended", ["resume"]).some((s) => /names another job: Open score entry/.test(s)), "score entry filled beside Resume play was not caught").toBe(true);

  // The home's head, where it names a job, joins the answer: "Upcoming" (wait) against a card that says final is a finding.
  const headSwapped = consistent();
  headSwapped.headText = "zz event · Upcoming";
  headSwapped.head = "wait";
  const f2 = judge(headSwapped, "control head", ["final"]);
  expect(f2.some((s) => /surfaces name different jobs/.test(s) && /home head/.test(s)), `a head naming another job was not caught: ${f2.join(" | ") || "no findings"}`).toBe(true);
  // A What's next line for the open event is a finding by itself, and the absence of one is not.
  const listed = consistent();
  listed.nextLines = [{ key: "final", text: "zz event Make results final" }];
  const f3 = judge(listed, "control listed", ["final"]);
  expect(f3.some((s) => /What's next lists the open event/.test(s)), `a What's next line for the open event was not caught: ${f3.join(" | ") || "no findings"}`).toBe(true);
  // A close button that has vanished is not a word finding: the walk's hard check is `some(key === "close")`.
  const noClose = consistent();
  noClose.primaries = [{ key: "score", name: "Open score entry" }];
  expect(noClose.primaries.some((p) => p.key === "close")).toBe(false);

  // Results not signed off: the surface that leaves them out is named, and one that still asks after they are signed off is too.
  const waiting = consistent();
  waiting.trackNowText = "4 results are still waiting to be signed off, so the result is not settled yet.";
  const f4 = signOffFindings(waiting, "control sign-off", true);
  expect(f4.length, f4.join(" | ")).toBe(1);
  expect(f4[0]).toContain("Dock's line");
  expect(signOffFindings(waiting, "control sign-off", false)[0]).toContain("job card");
  expect(signOffFindings(consistent(), "control sign-off", false)).toEqual([]);

  const wrongWord = consistent();
  wrongWord.primaries = [{ key: "close", name: "Close Round 1" }];
  expect(wordFindings(wrongWord, "control word", "Week").length, "a league saying Round was not caught").toBe(1);
  expect(wordFindings(wrongWord, "control word", "Round")).toEqual([]);
  // The close button's own check: a league's "Close Round 1" is a finding, "Close Week 1" is not, a cup's "Close Week 1" is.
  expect(closeButtonFindings(wrongWord, "control button", "Week").length, "a league button saying Round was not caught").toBe(1);
  expect(closeButtonFindings(wrongWord, "control button", "Round")).toEqual([]);
  const weekRead = consistent();
  weekRead.primaries = [{ key: "close", name: "Close Week 1" }];
  expect(closeButtonFindings(weekRead, "control button", "Week")).toEqual([]);
  expect(closeButtonFindings(weekRead, "control button", "Session").length, "a cup button saying Week was not caught").toBe(1);
});
