import type { Request } from "@playwright/test";
import { test, expect, closeAll, type Page } from "./coverage";
import { prisma, makeClub, dropClub, makeEvent, signIn, signInWith, memberSession, dayIn, CARD_PARS } from "./rounds-fixture";
import { keepCardOf } from "./keep-on-play";
import { live } from "./live";
import { watchPageErrors } from "./page-errors";
import { certifiedLine } from "./score-pad";

/**
 * A SCORE PUT BACK AFTER ITS SAVE'S ANSWER WAS LOST: rows B1, B2 and B3 of the QA Director's list for the lost scores (20 Dec 2026).
 *
 * One fault at three places. A score is sent, the club stores it, and the answer is lost on the way back. The person puts the
 * hole back. The club must then hold what the screen shows, and nobody is asked about a tap of their own. The unit rows hold
 * this at every door; a browser adds the real queue, the phone's own store, a reload and the signature at the end.
 *
 * What was expected on the base it was written on, each RED at the line that polls the club after the hole was put back:
 *
 *   B1 put back   RED   round-code card: 4, then 5 (stored, unheard), then 4. The club keeps the 5
 *   B1 cleared    RED   round-code card: blank, then 5 (stored, unheard), then blank. The club keeps the 5
 *   B2 once       STAY  tapped match: Edda (stored, unheard), taken off. The club has it blank, and the result is confirmed at the desk
 *   B2 twice      RED   the same, with Halved tapped in between and never arriving. The club keeps Edda's hole
 *   B3 (three)    RED   Score entry: 4, then 5 (stored, unheard), then 6 (never arrived), then 4. The club keeps the 5
 *
 * B3 with one lost answer, and B2 on a phone with one, are right already: `a-score-put-back-is-what-the-club-holds.spec.ts`,
 * `a-sides-score-put-back-is-what-the-club-holds.spec.ts`, `a-match-hole-put-back-on-a-phone-is-what-the-club-holds.spec.ts`.
 * So B3 here is the harder half: the screen must not name the 6, which the club never had, as the score it is changing.
 *
 * Every test has its own club `zz-lostback-*`, invented names, `@example.invalid`, dropped in a `finally`.
 */

// The signal is taken away by `page.route`, which a service worker would go round. Not serial: a red row must not hide the next.
test.use({ serviceWorkers: "block" });

const PUT_BACK = "the club does not hold the score put back: it still has the one whose answer was lost";

/** A mark of its own for each test, so tests running side by side never drop each other's club. */
const markOf = (key: string, project: string) => `zz-lostback-${key}-${project.replace(/[^a-z]/gi, "").toLowerCase()}`;

/**
 * A weak signal for this screen's saves and nothing else. While it is gone the FIRST save reaches the club and its answer is
 * lost; every later one, the phone's own second tries included, never arrives. No timers: the test says when it goes and returns.
 */
async function weakSignal(page: Page, path: string, isSave: (body: string) => boolean) {
  const bodyOf = (req: Request) => (req.method() === "POST" ? (req.postData() ?? "") : "");
  const state = { gone: false, stored: 0, lost: 0, dropped: [] as string[] };
  await page.route((url) => url.pathname === path, async (route) => {
    const body = bodyOf(route.request());
    if (!state.gone || !isSave(body)) return route.fallback();
    if (state.stored === 0) {
      state.stored += 1;
      await route.fetch();
    } else {
      state.dropped.push(body);
    }
    await route.abort("internetdisconnected").catch(() => undefined);
  });
  page.on("requestfailed", (req) => {
    if (isSave(bodyOf(req))) state.lost += 1;
  });
  return {
    goes: () => {
      state.gone = true;
    },
    /** The signal is back, and the page is told so as the browser would tell it. */
    returns: async () => {
      state.gone = false;
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
    },
    /** CONTROL: one save was stored and the screen has been told its answer never came. */
    oneAnswerLost: async () => {
      await expect.poll(() => state.lost, { timeout: 45_000, message: "CONTROL: no answer was lost" }).toBeGreaterThanOrEqual(1);
      expect(state.stored, "CONTROL: the save whose answer was lost never reached the club").toBe(1);
    },
    /** CONTROL: a later save holding `what` was tried, and never arrived. */
    neverArrived: (what: string) =>
      expect
        .poll(() => state.dropped.some((body) => body.includes(what)), { timeout: 45_000, message: `CONTROL: no save holding ${what} was tried while the signal was gone` })
        .toBe(true),
  };
}

/** A save this test lost is the step's own doing. */
const noOtherErrors = (errors: string[]) => expect(errors.filter((e) => !/Load failed|Failed to fetch|NetworkError/.test(e))).toEqual([]);

const asCard = (said: string) => said.split("").map((c) => (c === "-" ? null : Number(c)));

/* ------------------------------------------------------------------ B1 */

const ALPHABET = "ABCDEFGHJKMNPQRTWXYZ2346789";
const roundCode = () => "ZZ" + Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");

const hole = (page: Page, n: number) => page.getByRole("button", { name: new RegExp(`^Hole ${n},`) });
const box = (page: Page, n: number) => page.getByLabel(`Strokes on hole ${n}`, { exact: true });

/** Press a figure on the card's own pad, then go back to the hole: the card moves on by itself. */
async function score(page: Page, n: number, strokes: number) {
  await hole(page, n).click();
  await page.getByRole("group", { name: `Score for hole ${n}`, exact: true }).getByRole("button", { name: new RegExp(`^${strokes}\\D`) }).click();
  await hole(page, n).click();
  await expect(box(page, n), `CONTROL: the ${strokes} on hole ${n} was not taken`).toHaveValue(String(strokes));
}

/** The card as the person sees it, hole by hole, "-" for a blank. */
async function shown(page: Page) {
  await expect(page.getByLabel(/^Strokes on hole \d+$/), "the card has not drawn").toBeEnabled({ timeout: 30_000 });
  let card = "";
  for (let n = 1; n <= 9; n += 1) {
    await hole(page, n).click();
    await expect(box(page, n)).toBeVisible();
    card += (await box(page, n).inputValue()) || "-";
  }
  return card;
}

const B1 = [
  { key: "putback", title: "a 4 put back over a 5", start: "444444444", at: 1, lost: "544444444", back: 4 as number | null, next: { at: 2, strokes: 3 }, after: "434444444", last: null },
  // Hole 3 is blank too, so the card stays unfinished until the end: a blank is put back, and only then is the round completed.
  { key: "cleared", title: "a hole cleared again after a 5", start: "4--444444", at: 2, lost: "45-444444", back: null, next: { at: 3, strokes: 4 }, after: "4-4444444", last: { at: 2, strokes: 6 } },
];

for (const row of B1) {
  test(`B1 RED: round-code card, ${row.title}, the answer lost: the club holds what the phone shows, after a reload and signed`, async ({ page }, info) => {
    test.skip(info.project.name === "small-phone", "nothing here is about a narrower phone");
    test.setTimeout(240_000);
    const mark = markOf(`code-${row.key}`, info.project.name);
    const errors: string[] = [];
    try {
      const society = await makeClub(mark, { timeZone: "UTC" });
      const { event, stages, players } = await makeEvent(society, "Autumn Meeting", {
        status: "live",
        stages: [{ scoringBasis: "gross", holes: 9 }],
        players: 2,
        flights: 1,
        event: {
          customPars: JSON.stringify(new Array(18).fill(4)),
          customYards: JSON.stringify(new Array(18).fill(380)),
          customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
          playerAccess: "code",
          scoreEntryBy: "players",
          scoreEntryWindow: "during",
          scoreApproval: "staff",
        },
      });
      const code = roundCode();
      const stageId = stages[0].id;
      const ann = players[0];
      await prisma.stage.update({ where: { id: stageId }, data: { accessCode: code, nine: "front" } });
      await prisma.scorecard.create({ data: { eventId: event.id, stageId, playerId: ann.id, strokes: JSON.stringify(asCard(row.start)), status: "entered" } });
      const held = () => prisma.scorecard.findUniqueOrThrow({ where: { stageId_playerId: { stageId, playerId: ann.id } } });
      const club = async () => (JSON.parse((await held()).strokes) as (number | null)[]).map((v) => v ?? "-").join("");

      // No account: the round code, and their own name.
      await page.context().clearCookies();
      watchPageErrors(page, errors, "the player, by the code");
      await page.goto("/play");
      await expect(page.getByLabel("Your code")).toBeEnabled({ timeout: 20_000 });
      await page.getByLabel("Your code").fill(code);
      await page.getByRole("button", { name: "Continue" }).click();
      await keepCardOf(page, ann.name);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(ann.name, { timeout: 30_000 });
      expect(await shown(page), "CONTROL: the card does not open on the club's scores").toBe(row.start);

      // savePlayCard(figures, {…}): the one save whose body opens with the card itself.
      const signal = await weakSignal(page, "/play", (body) => body.startsWith("[["));
      signal.goes();
      await score(page, row.at, 5);
      await signal.oneAnswerLost();
      expect(await club(), "CONTROL: the club did not store the save whose answer was lost").toBe(row.lost);

      if (row.back === null) {
        await box(page, row.at).fill("");
        await expect(box(page, row.at), "CONTROL: the hole was not cleared on the phone").toHaveValue("");
      } else {
        await score(page, row.at, row.back);
      }
      await signal.returns();
      // RED LINE (B1): today the club answers "not changed here" with its 5, and the phone turns to it.
      await expect.poll(club, { timeout: 45_000, message: PUT_BACK }).toBe(row.start);
      await expect(box(page, row.at), "the score put back was changed on the phone").toHaveValue(row.back === null ? "" : String(row.back));
      await expect(page.getByRole("button", { name: "Keep mine" }), "the person is asked about a score of their own").toHaveCount(0);

      await score(page, row.next.at, row.next.strokes);
      await expect.poll(club, { timeout: 45_000, message: "the next hole is not at the club" }).toBe(row.after);
      await expect(hole(page, row.next.at), "the next hole is never called Sent").toHaveAccessibleName(/, sent$/, { timeout: 45_000 });
      await page.reload();
      expect(await shown(page), "after a reload the phone does not show the card the club holds").toBe(row.after);
      expect(await club(), "opening the card again changed it at the club").toBe(row.after);

      if (row.last) await score(page, row.last.at, row.last.strokes);
      const signed = await shown(page);
      await page.getByRole("button", { name: "Certify my card" }).click();
      await expect(certifiedLine(page), "the phone does not say the card is signed").toBeVisible({ timeout: 30_000 });
      const card = await held();
      expect({ status: card.status, by: card.certifiedBy }, "the card is not signed by the player").toEqual({ status: "certified", by: ann.name });
      // Rule 3.3b: the player certifies the hole scores. What was signed for is what they were shown.
      expect(await club(), "the player signed for scores the phone did not show").toBe(signed);
      expect(signed).toBe(row.last ? "464444444" : row.after);
      noOtherErrors(errors);
    } finally {
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}

/* ------------------------------------------------------------------ B2 */

const HOLES = 9;
const AILSA = "Zz Ailsa";

/** A four-ball in a team session, kept by tapping who won each hole: four holes to Ailsa's side, the fifth to play. */
async function tappedMatch(mark: string) {
  const society = await makeClub(mark, { timeZone: "UTC" });
  const { event, stages } = await makeEvent(society, "Winter Cup", {
    status: "live",
    stages: [{ type: "Team Session", format: "Four-Ball", scoringBasis: "gross", holes: HOLES }],
    players: 0,
    event: {
      format: "match",
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(380)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
    },
  });
  const eventId = event.id;
  const stageId = stages[0].id;
  await prisma.stage.update({ where: { id: stageId }, data: { nine: "front", lineupPublished: true } });
  const side = async (flight: string, names: string[], position: number) => {
    const group = await prisma.group.create({ data: { eventId, name: flight, position } });
    const members = [];
    for (const [i, name] of names.entries()) {
      members.push(
        await prisma.player.create({
          data: { eventId, groupId: group.id, name, email: `${mark}-${position}${i}@example.invalid`, status: "confirmed", seed: position * 2 + i + 1, handicap: 0 },
        }),
      );
    }
    const team = await prisma.team.create({
      data: { eventId, stageId, name: names.join(" & "), clubGroupId: group.id, members: { create: members.map((m, i) => ({ playerId: m.id, position: i })) } },
    });
    return { team, email: members[0].email };
  };
  const blues = await side("Blues", [AILSA, "Zz Bram"], 0);
  const whites = await side("Whites", ["Zz Edda", "Zz Finn"], 1);
  const carrier = await prisma.group.create({ data: { eventId, name: "Four-Ball, session 1", position: 2, stageId, isCarrier: true } });
  const match = await prisma.match.create({
    data: {
      eventId,
      stageId,
      groupId: carrier.id,
      round: 1,
      playerAId: "",
      playerBId: "",
      teamAId: blues.team.id,
      teamBId: whites.team.id,
      holes: JSON.stringify(Array.from({ length: HOLES }, (_, i) => (i < 4 ? "A" : null))),
    },
  });
  const { session } = await memberSession(eventId, blues.email, AILSA);
  return { society, eventId, stageId, matchId: match.id, ailsa: session };
}

/** An answer to who won a hole, pressed. Pressing the one already given takes it off. */
async function answer(page: Page, n: number, button: RegExp, then: RegExp) {
  await hole(page, n).click();
  await page.getByRole("group", { name: `Who won hole ${n}`, exact: true }).getByRole("button", { name: button }).click();
  await expect(hole(page, n), `CONTROL: the tap on hole ${n} was not taken`).toHaveAccessibleName(then);
}

for (const row of [
  { key: "once", expected: "STAY", title: "one tap" },
  { key: "twice", expected: "RED", title: "a second answer that never arrived" },
]) {
  test(`B2 ${row.expected}: tapped match, a hole taken off after a lost answer (${row.title}): the club has it blank, and the result is confirmed`, async ({ page, browser, baseURL }, info) => {
    test.skip(info.project.name === "small-phone", "nothing here is about a narrower phone");
    test.setTimeout(240_000);
    const mark = markOf(`match-${row.key}`, info.project.name);
    const errors: string[] = [];
    try {
      const { society, eventId, stageId, matchId, ailsa } = await tappedMatch(mark);
      const held = () => prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { holes: true, scoreStatus: true } });
      const club = async () => (JSON.parse((await held()).holes) as (string | null)[]).map((h) => h ?? "-").join("");

      watchPageErrors(page, errors, "Ailsa");
      await page.context().clearCookies();
      await signInWith(page.context(), baseURL!, ailsa, eventId);
      await page.goto(`/me/match?m=${encodeURIComponent(matchId)}`);
      await expect(hole(page, 4)).toBeVisible({ timeout: 30_000 });
      await expect(hole(page, 4), "CONTROL: the match does not open on the club's holes").toHaveAccessibleName(/won by .*Zz Ailsa/, { timeout: 30_000 });

      const signal = await weakSignal(page, "/me/match", (body) => body.startsWith(`["${matchId}",[`));
      signal.goes();
      await answer(page, 5, /^Hole 5 to .*Zz Edda/, /won by .*Zz Edda/);
      await signal.oneAnswerLost();
      expect(await club(), "CONTROL: the club did not store the save whose answer was lost").toBe("AAAAB----");

      if (row.key === "twice") {
        await answer(page, 5, /^Hole 5 halved/, /halved/);
        await signal.neverArrived('"H"');
        expect(await club(), "CONTROL: the second answer reached the club").toBe("AAAAB----");
        await answer(page, 5, /^Hole 5 halved/, /not played/);
      } else {
        await answer(page, 5, /^Hole 5 to .*Zz Edda/, /not played/);
      }
      await signal.returns();
      // RED LINE (B2 twice): today the phone names Halved as what it read, the club still has Edda's, and Ailsa is asked about her own tap.
      await expect.poll(club, { timeout: 45_000, message: PUT_BACK }).toBe("AAAA-----");
      await expect(hole(page, 5), "the hole taken off came back on the phone").toHaveAccessibleName(/not played/);
      await expect(page.getByRole("button", { name: "Keep mine" }), "the person is asked about a score of their own").toHaveCount(0);

      // Ailsa's hole after all: five up with four to play (Rule 3.2a(3)), and the match is over.
      await answer(page, 5, /^Hole 5 to .*Zz Ailsa/, /won by .*Zz Ailsa/);
      await expect.poll(club, { timeout: 45_000, message: "the hole tapped last is not at the club" }).toBe("AAAAA----");
      await expect(hole(page, 5), "the hole tapped last is never called Sent").toHaveAccessibleName(/, sent$/, { timeout: 45_000 });

      const office = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
      try {
        await signIn(office, baseURL!, society, eventId);
        const desk = await office.newPage();
        watchPageErrors(desk, errors, "the secretary");
        await desk.goto(`/entry?round=${encodeURIComponent(stageId)}`);
        const signOff = desk.getByRole("group", { name: "Sign off this result" });
        await expect(signOff).toContainText("Awaiting approval: 5&4", { timeout: 30_000 });
        await signOff.getByRole("button", { name: "Confirm result" }).click();
        await expect.poll(async () => (await held()).scoreStatus, { timeout: 30_000, message: "the result was not confirmed" }).toBe("confirmed");
        expect(await club(), "the result confirmed is not the one tapped").toBe("AAAAA----");
      } finally {
        await closeAll(office);
      }
      noOtherErrors(errors);
    } finally {
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}

/* ------------------------------------------------------------------ B3 */

const READ = 4;
const TYPED = 5;
const TYPED_NEXT = 6;

for (const door of ["console", "casual", "side"] as const) {
  test(`B3 RED: Score entry, ${door} card: a 4 put back after a 5 (answer lost) and a 6 (never arrived) is what the club holds`, async ({ page, context, baseURL }, info) => {
    test.skip(info.project.name === "small-phone", "nothing here is about a narrower phone");
    test.setTimeout(240_000);
    const mark = markOf(`entry-${door}`, info.project.name);
    const errors: string[] = [];
    try {
      const society = await makeClub(mark, { timeZone: "UTC" });
      if (door === "casual") await prisma.organization.update({ where: { id: society.orgId }, data: { kind: "personal" } });
      const { event, stages, players } = await makeEvent(society, "Sunday Round", {
        status: "live",
        stages: [{ scoringBasis: "gross", playedOn: dayIn("UTC"), ...(door === "side" ? { format: "Best Ball" } : {}) }],
        players: 2,
        event: { launchedAt: new Date(), ...(door === "casual" ? { shape: "match" } : {}) },
      });
      const eventId = event.id;
      const stageId = stages[0].id;
      const ann = players[0];
      const strokes = JSON.stringify(CARD_PARS.map((_, i) => (i === 0 ? READ : null)));
      let opens = `["${stageId}",`;
      if (door === "side") {
        const team = await prisma.team.create({
          data: { eventId, stageId, name: "Zz Heron", seed: 1, members: { create: players.map((p, position) => ({ playerId: p.id, position })) } },
        });
        await prisma.teamScorecard.create({ data: { eventId, stageId, matchId: "", teamId: team.id, playerId: ann.id, strokes } });
        opens = `["${team.id}",`;
      } else {
        await prisma.scorecard.create({ data: { eventId, stageId, playerId: ann.id, strokes, status: "entered" } });
      }
      const firstHole = async () => {
        const where = { where: { stageId, playerId: ann.id } };
        const row = door === "side" ? await prisma.teamScorecard.findFirstOrThrow(where) : await prisma.scorecard.findFirstOrThrow(where);
        return (JSON.parse(row.strokes) as (number | null)[])[0];
      };

      watchPageErrors(page, errors, "the secretary");
      await signIn(context, baseURL!, society, eventId);
      await page.goto("/entry");
      const full = page.getByRole("button", { name: door === "casual" ? "See the full card" : "Full card" });
      await live(full);
      await full.click();
      if (door !== "side") await page.getByLabel("Player", { exact: true }).selectOption(ann.id);
      const first = page.getByLabel(door === "side" ? `${ann.name}, hole 1, par ${CARD_PARS[0]}` : `Hole 1, par ${CARD_PARS[0]}`, { exact: true });
      await expect(first, "CONTROL: the card does not open on the club's score").toHaveValue(String(READ));
      /** A casual round has no button: it saves itself a moment after the last figure. */
      const save = async () => {
        if (door === "console") await page.getByRole("button", { name: "Save scorecard" }).click();
        if (door === "side") await page.getByRole("button", { name: "Save card" }).first().click();
      };

      const signal = await weakSignal(page, "/entry", (body) => body.startsWith(opens));
      signal.goes();
      await first.fill(String(TYPED));
      await save();
      await signal.oneAnswerLost();
      expect(await firstHole(), "CONTROL: the club did not store the save whose answer was lost").toBe(TYPED);

      await first.fill(String(TYPED_NEXT));
      await save();
      await signal.neverArrived(`[${TYPED_NEXT},`);
      expect(await firstHole(), "CONTROL: the second save reached the club").toBe(TYPED);

      await signal.returns();
      await first.fill(String(READ));
      await save();
      // RED LINE (B3): today the card names the 6 as what it read, the club still has the 5, and the scorer is asked about their own figures.
      await expect.poll(firstHole, { timeout: 45_000, message: PUT_BACK }).toBe(READ);
      await expect(first, "the score put back was changed on the screen").toHaveValue(String(READ));
      await expect(page.getByRole("button", { name: "Keep mine" }), "the person is asked about a score of their own").toHaveCount(0);
      noOtherErrors(errors);
    } finally {
      await dropClub(mark);
      await prisma.$disconnect();
    }
  });
}
