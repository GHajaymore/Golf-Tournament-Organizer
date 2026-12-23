import { test, expect, type Page, type TestInfo } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { live } from "./live";
import { pressRadio } from "./press-radio";
import * as rf from "./rounds-fixture";

/**
 * A SAVE WHOSE ANSWER WAS LOST, THEN THE FIRST CHOICE PUT BACK, IS THE ORGANIZER'S OWN CHANGE, NOT ANOTHER SCREEN'S (the CI red of
 * #1895, 23 Dec 2026, on Event setup and Players & scoring; the builder's finding 1). Hard cases by the Test Engineer, not the builder.
 *
 * The secretary changes a decision of the tournament on a poor signal and presses Save. The club stores it; the answer is lost on the
 * way back, so the screen says it may not have saved. They change their mind and put the first choice back: it is what the screen
 * opened on, and NOT what the club now holds, so it has to be sent, and it is over their OWN lost change. Nobody else touched the
 * row: refusing it as "changed on another screen", or calling it Saved without sending it, leaves the club holding what they took back.
 *
 *   Event setup         the Overall result: Stroke play, Match play stored and its answer lost, Stroke play put back
 *   Players & scoring   who may play other tees: own tees, a flight's tees stored and its answer lost, own tees put back
 *
 * Each with a CONTROL where every answer arrives: the same choices, the second put back after a save that was answered. The answer is
 * lost as `a-lost-answer-is-never-called-saved.spec.ts` loses it: the club runs the press, and its answer goes no further. Every save
 * of the decision is written down in the order it was sent, with the figure it said it saw.
 *
 * RED on bd0e27384 by reading (not run here): the two lost walks; their controls green. Their own club and event, invented names.
 * Not here: a DIFFERENT choice after a save that never reached the club (awaits a ruling).
 */
test.use({ storageState: { cookies: [], origins: [] }, serviceWorkers: "block" });
test.afterAll(async () => {
  await rf.prisma.$disconnect();
});

const desktopOnly = (info: TestInfo) => test.skip(info.project.name !== "desktop", "what is sent and stored is the same at every width");
const markFor = (n: string, info: TestInfo) => `zz-lostput-${n}-${info.project.name}-x`;

/** What a screen says of an answer that never came. */
const MAY_NOT_HAVE = /may not have saved|cannot tell whether this went through|may already have gone through/;
/** What a screen says of a figure changed on another screen (the ruling's words, `saysChangedElsewhere`). */
const ANOTHER_SCREEN = /(on another screen|meanwhile)\. (Look again before saving|You (typed|cleared|chose) )/;

const SI = [7, 3, 11, 1, 15, 5, 17, 9, 13, 8, 4, 12, 2, 16, 6, 18, 10, 14];
const FLIGHT_TEES = "A flight may play its own tees";
const OWN_TEES = "A flight or a player may play their own tees";

type Press = { sent: string | null; saw: string | null };

/**
 * Every save this page posts to /event that sends `fact`: the figure it sent and the one it said it saw, in order. `loseTheNext`: the
 * next one reaches the club, which runs it, and its answer goes no further. `answerTo`: the answer to the next one sending `figure`.
 */
async function watchSaves(page: Page, fact: string) {
  const presses: Press[] = [];
  let lose = false;
  const figureIn = (part: string) => part.match(new RegExp(`"${fact}":"([^"]*)"`))?.[1] ?? null;
  const sending = (body: string) => figureIn(body.split('"saw":')[0]);
  await page.route((url) => url.pathname === "/event", async (route) => {
    const r = route.request();
    const body = r.method() === "POST" ? (r.postData() ?? "") : "";
    const sent = sending(body);
    if (sent === null) return route.fallback();
    presses.push({ sent, saw: figureIn(body.split('"saw":')[1] ?? "") });
    if (!lose) return route.fallback();
    lose = false;
    await route.fetch(); // the club runs it, and its answer goes no further
    await route.abort("connectionfailed");
  });
  return {
    presses,
    loseTheNext: () => {
      lose = true;
    },
    answerTo: (figure: string) =>
      page.waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/event" && sending(r.request().postData() ?? "") === figure,
        { timeout: 30_000 },
      ),
  };
}

const said = (page: Page, words: RegExp) => page.locator("main").getByText(words).locator("visible=true");

type World = { page: Page; club: rf.Club; signIn: (eventId: string) => Promise<void> };

function walk(title: string, n: string, body: (w: World) => Promise<void>) {
  test(title, async ({ page, context, baseURL }, info) => {
    desktopOnly(info);
    test.setTimeout(120_000);
    const errors: string[] = [];
    watchPageErrors(page, errors, "secretary");
    const mark = markFor(n, info);
    const club = await rf.makeClub(mark);
    try {
      await body({ page, club, signIn: (eventId) => rf.signIn(context, baseURL!, club, eventId) });
    } finally {
      await rf.dropClub(mark);
    }
    expect(errors, errors.join("\n")).toEqual([]);
  });
}

/* ------------------------------------------------------------------ Event setup: the Overall result */

async function eventOnStrokePlay(w: World) {
  const { event } = await rf.makeEvent(w.club, "Spring Medal", { status: "draft", stages: [{}], players: 2 });
  await w.signIn(event.id);
  const formatHeld = async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { format: true } })).format;
  expect(await formatHeld(), "CONTROL: the fixture is not on stroke play, so this proves nothing").toBe("stroke");
  const details = w.page.locator("main section#details");
  const stroke = details.getByRole("radio", { name: "Stroke play", exact: true });
  const match = details.getByRole("radio", { name: "Match play", exact: true });
  const saveEvent = details.getByRole("button", { name: "Save event", exact: true });
  const saved = details.getByRole("button", { name: "Saved", exact: true });
  const saves = await watchSaves(w.page, "format");
  await w.page.goto(`/event?bust=${Date.now()}`);
  await expect(stroke, "Event setup does not open on the stroke play the club holds").toBeChecked({ timeout: 20_000 });
  await live(stroke, "the Stroke play choice");
  return { formatHeld, stroke, match, saveEvent, saved, saves };
}

test.describe("Event setup: the Overall result", () => {
  walk("CONTROL: Match play saved and answered, Stroke play put back is sent and Saved", "esc", async (w) => {
    const e = await eventOnStrokePlay(w);
    await pressRadio(e.match);
    const first = e.saves.answerTo("match");
    await e.saveEvent.click();
    await first;
    await expect.poll(e.formatHeld, { timeout: 20_000, message: "CONTROL: Match play was never stored" }).toBe("match");
    await expect(e.saved, "CONTROL: the answer came and the form does not say Saved").toBeVisible({ timeout: 20_000 });

    await pressRadio(e.stroke);
    await expect(e.saveEvent, "CONTROL: Stroke play put back after a save cannot be sent").toBeEnabled();
    const second = e.saves.answerTo("stroke");
    await e.saveEvent.click();
    await second;
    await expect.poll(e.formatHeld, { timeout: 20_000, message: "CONTROL: Stroke play put back after a save was not stored" }).toBe("stroke");
    await expect(said(w.page, ANOTHER_SCREEN), "CONTROL: the put-back is said to be another screen's change").toHaveCount(0);
    expect(e.saves.presses, "CONTROL: a format was sent that nobody chose, or with a figure nobody saw").toEqual([
      { sent: "match", saw: "stroke" },
      { sent: "stroke", saw: "match" },
    ]);
  });

  walk("Match play stored and its answer lost, Stroke play put back: sent as the organizer's own, stored and Saved", "esl", async (w) => {
    const e = await eventOnStrokePlay(w);
    e.saves.loseTheNext();
    await pressRadio(e.match);
    await e.saveEvent.click();
    await expect(said(w.page, MAY_NOT_HAVE).first(), "the lost answer is not said beside Save event").toBeVisible({ timeout: 20_000 });
    await expect.poll(e.formatHeld, { timeout: 20_000, message: "CONTROL: the club did not store match play, so no answer was lost" }).toBe("match");
    await expect(e.saved, "a save whose answer was lost is called Saved").toHaveCount(0);

    // Stroke play put back: what the screen opened on, and NOT what the club holds.
    await pressRadio(e.stroke);
    await expect(e.saveEvent, "Stroke play put back after a lost answer cannot be sent: the button says Saved over a club that holds match play").toBeEnabled({ timeout: 10_000 });
    const answered = e.saves.answerTo("stroke");
    await e.saveEvent.click();
    await answered;
    await expect
      .poll(e.formatHeld, { timeout: 20_000, message: "the organizer's own lost save, put back, was refused as another screen's: the club still holds match play" })
      .toBe("stroke");
    await expect(said(w.page, ANOTHER_SCREEN), "the put-back is said to be another screen's change").toHaveCount(0);
    await expect(e.saved, "the put-back was stored and the form does not say Saved").toBeVisible({ timeout: 20_000 });
    expect(e.saves.presses, "a format was sent that nobody chose, or the put-back did not say it saw its own lost match play").toEqual([
      { sent: "match", saw: "stroke" },
      { sent: "stroke", saw: "match" },
    ]);
  });
});

/* ------------------------------------------------------------------ Players & scoring: who may play other tees */

async function eventOnOwnTees(w: World) {
  const course = await rf.prisma.course.create({
    data: {
      organizationId: w.club.orgId,
      name: `${w.club.mark} Hollins Moss`,
      pars: JSON.stringify(rf.CARD_PARS),
      yards: JSON.stringify(rf.CARD_PARS.map((p) => p * 100)),
      strokeIndex: JSON.stringify(SI),
    },
  });
  const par = rf.CARD_PARS.reduce((a, b) => a + b, 0);
  const [, white] = await Promise.all([
    rf.prisma.tee.create({ data: { courseId: course.id, name: "Blue", courseRating: 72.4, slopeRating: 134, par, position: 0, gender: "any" } }),
    rf.prisma.tee.create({ data: { courseId: course.id, name: "White", courseRating: 70.1, slopeRating: 127, par, position: 1, gender: "any" } }),
  ]);
  const { event } = await rf.makeEvent(w.club, "Autumn Medal", {
    status: "draft",
    stages: [{}],
    players: 2,
    event: { courseId: course.id, defaultTeeId: white.id, course: course.name, teePolicy: "own" },
  });
  await rf.prisma.eventCourse.create({ data: { eventId: event.id, courseId: course.id } });
  await w.signIn(event.id);
  const policyHeld = async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { teePolicy: true } })).teePolicy;
  const scoring = w.page.locator("main section#scoring");
  const policy = scoring.getByRole("group", { name: "Who may play other tees" });
  const flight = policy.getByRole("radio", { name: FLIGHT_TEES });
  const own = policy.getByRole("radio", { name: OWN_TEES });
  const saveSettings = scoring.getByRole("button", { name: /^Save settings/ }).first();
  const saved = scoring.getByRole("button", { name: "Saved", exact: true });
  const saves = await watchSaves(w.page, "teePolicy");
  await w.page.goto(`/event?bust=${Date.now()}`);
  await expect(own, "Players & scoring does not open on the own tees the club holds").toBeChecked({ timeout: 20_000 });
  await live(own, "the own tees choice");
  return { policyHeld, flight, own, saveSettings, saved, saves };
}

test.describe("Players & scoring: who may play other tees", () => {
  walk("CONTROL: a flight's tees saved and answered, own tees put back is sent and Saved", "psc", async (w) => {
    const p = await eventOnOwnTees(w);
    await pressRadio(p.flight);
    const first = p.saves.answerTo("flight");
    await p.saveSettings.click();
    await first;
    await expect.poll(p.policyHeld, { timeout: 20_000, message: "CONTROL: a flight's tees were never stored" }).toBe("flight");
    await expect(p.saved, "CONTROL: the answer came and the card does not say Saved").toBeVisible({ timeout: 20_000 });

    await pressRadio(p.own);
    await expect(p.saveSettings, "CONTROL: own tees put back after a save cannot be sent").toBeEnabled();
    const second = p.saves.answerTo("own");
    await p.saveSettings.click();
    await second;
    await expect.poll(p.policyHeld, { timeout: 20_000, message: "CONTROL: own tees put back after a save were not stored" }).toBe("own");
    await expect(said(w.page, ANOTHER_SCREEN), "CONTROL: the put-back is said to be another screen's change").toHaveCount(0);
    expect(p.saves.presses, "CONTROL: a policy was sent that nobody chose, or with a figure nobody saw").toEqual([
      { sent: "flight", saw: "own" },
      { sent: "own", saw: "flight" },
    ]);
  });

  walk("a flight's tees stored and the answer lost, own tees put back: sent as the organizer's own, stored and Saved", "psl", async (w) => {
    const p = await eventOnOwnTees(w);
    p.saves.loseTheNext();
    await pressRadio(p.flight);
    await p.saveSettings.click();
    await expect(said(w.page, MAY_NOT_HAVE).first(), "the lost answer is not said beside Save settings").toBeVisible({ timeout: 20_000 });
    await expect.poll(p.policyHeld, { timeout: 20_000, message: "CONTROL: the club did not store a flight's tees, so no answer was lost" }).toBe("flight");
    await expect(p.flight, "the policy the organizer chose is gone from the card").toBeChecked();

    // Own tees put back: what the card opened on, and NOT what the club holds.
    await pressRadio(p.own);
    await expect(p.saveSettings, "own tees put back after a lost answer cannot be sent: Save settings is shut over a club that holds a flight's tees").toBeEnabled({ timeout: 10_000 });
    const answered = p.saves.answerTo("own");
    await p.saveSettings.click();
    await answered;
    await expect
      .poll(p.policyHeld, { timeout: 20_000, message: "the organizer's own lost choice, put back, was refused as another screen's: the club still holds a flight's tees" })
      .toBe("own");
    await expect(said(w.page, ANOTHER_SCREEN), "the put-back is said to be another screen's change").toHaveCount(0);
    await expect(p.saved, "the put-back was stored and the card does not say Saved").toBeVisible({ timeout: 20_000 });
    expect(p.saves.presses, "a policy was sent that nobody chose, or the put-back did not say it saw its own lost choice").toEqual([
      { sent: "flight", saw: "own" },
      { sent: "own", saw: "flight" },
    ]);
  });
});
