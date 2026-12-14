import { test, expect, closeAll } from "./coverage";
import { watchPageErrors } from "./page-errors";
import * as rf from "./rounds-fixture";
import { pressComplete } from "./end-early";
import { pressRadio } from "./press-radio";
import { live } from "./live";
import { NO_PLACE_ON_THE_TABLE, readList, staffBoard, staffFlight, totalNote, leadersOnToday } from "./final-boards";

/**
 * EACH FLIGHT HAS ITS OWN FINAL, AND WHEN THE LEADER LOSES HIS, NOBODY IS FIRST UNTIL THE COMMITTEE SAYS.
 *
 * Journey: results and money. Just before: three rounds are closed, a stroke round and then one final in each flight (a
 * Single Match Stage between two named players), both played out. Here: the secretary presses Complete and is NOT asked who
 * won a play-off (nothing was halved: nobody is first, so there is no first place to settle); the organizer's board, the
 * prize picker and the report say so in the same words; the honours board offers the committee's own choice, refuses
 * "Put on the board" until somebody is named, and, once it is, records the committee's words; the report then leads with
 * that name and still shows both flights' winners. Just after: the leader's own phone says he is not ranked.
 *
 * The cards, worked by hand (handicap 0, par = the fixture's 71, `CARD_PARS`; Flight A is P1 to P3, Flight B P4 to P6; each
 * takes one more than par on the holes named in `OVER`): P4 71, P1 72, P5 73, P2 74, P3 79, P6 80, which is the tournament's
 * order after the rounds. The Flight B final is between P4 (71) and P5 (73), the Flight A final between P1 (72) and P2
 * (74). P2 beats P1 3&2 (three
 * up after three holes, then thirteen halved, two to play: Rules of Golf 3.2a, a match is over when a side leads by more
 * holes than remain), and P5 beats P4 2&1 (two up, one to play). P4 led after the rounds and lost the final of his flight,
 * and he is first overall unless the final reverses it: it does, so nobody is, and the title is the committee's.
 *
 * Their own club and event per size, invented names, dropped in the finally. Desktop and the phone: the two sizes whose
 * box and boards are drawn differently. Memory: light, three pages and a phone.
 */
test.use({ storageState: { cookies: [], origins: [] } });

/** Par is the fixture's 71; the holes (index 0 is the 1st) on which each player takes one more than it. */
const OVER = [[0], [0, 1, 2], Array.from({ length: 8 }, (_, h) => h), [], [0, 1], Array.from({ length: 9 }, (_, h) => h)];
const card = (i: number) => JSON.stringify(rf.CARD_PARS.map((par, h) => par + (OVER[i].includes(h) ? 1 : 0)));

/** A match with a result: `A` wins the first `up` holes, the rest to the `played`th are halved, the others not played. */
const holesOf = (up: number, played: number) => Array.from({ length: 18 }, (_, h) => (h >= played ? null : h < up ? "A" : "H"));

test("each flight plays its own final; the leader lost his, so nobody is first, and the committee names the title", async ({ page, context, browser, baseURL }, testInfo) => {
  test.skip(!["desktop", "phone"].includes(testInfo.project.name), "the boards and the box have two shapes, a desktop's and a phone's");
  test.setTimeout(150_000);
  const errors: string[] = [];
  watchPageErrors(page, errors, "secretary");
  const mark = `zz-flight-finals-${testInfo.project.name}`;
  const club = await rf.makeClub(mark, { timeZone: "UTC" });
  const fresh = () => browser.newContext({ ...testInfo.project.use, baseURL, serviceWorkers: "block", storageState: { cookies: [], origins: [] } });
  const anon = await fresh();
  const phone = await fresh();
  try {
    const day = rf.dayIn("UTC");
    const { event, stages, players } = await rf.makeEvent(club, "Club Championship", {
      status: "live",
      stages: [
        { playedOn: day, scoringBasis: "gross" },
        { type: "Single Match Stage", format: "Match Play", playedOn: day, scoringBasis: "gross" },
        { type: "Single Match Stage", format: "Match Play", playedOn: day, scoringBasis: "gross" },
      ],
      players: 6,
      flights: 2,
      event: { launchedAt: new Date(), leaderboardVisibility: "public" },
    });
    const [round, finalA, finalB] = stages;
    const [p1, p2, p3, p4, p5, p6] = players;
    await rf.prisma.player.updateMany({ where: { eventId: event.id }, data: { handicap: 0 } });
    for (const [i, p] of players.entries()) await rf.prisma.scorecard.create({ data: { eventId: event.id, stageId: round.id, playerId: p.id, strokes: card(i), status: "approved" } });

    // One final per flight: P2 (playerA) beats P1 in A, P5 (playerA) beats P4 in B. Each sits in the round's carrier group.
    const meet = async (stage: { id: string }, n: number, a: { id: string }, b: { id: string }, holes: Array<string | null>) => {
      await rf.prisma.stage.update({ where: { id: stage.id }, data: { singleMatchRule: JSON.stringify({ kind: "named", a: a.id, b: b.id }) } });
      const carrier = await rf.prisma.group.create({ data: { eventId: event.id, stageId: stage.id, isCarrier: true, name: `Match Play — Round ${n}`, position: 10 + n } });
      await rf.prisma.match.create({
        data: { eventId: event.id, stageId: stage.id, groupId: carrier.id, round: 1, playerAId: a.id, playerBId: b.id, holes: JSON.stringify(holes), scoreStatus: "confirmed" },
      });
    };
    await meet(finalA, 2, p2, p1, holesOf(3, 16));
    await meet(finalB, 3, p5, p4, holesOf(2, 17));
    for (const s of stages) await rf.prisma.stage.update({ where: { id: s.id }, data: { closedAt: new Date() } });
    const categories = ["Flight A — Winner", "Flight B — Winner", "First prize", "Best gross"];
    for (const [i, category] of categories.entries()) await rf.prisma.prize.create({ data: { eventId: event.id, category, position: i + 1, amount: 0 } });
    await rf.signIn(context, baseURL!, club, event.id);

    // 1. Complete: nobody is first, so the box asks nothing about first place, and the results are made final.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await pressComplete(page);
    const box = page.getByRole("alertdialog");
    const make = box.getByRole("button", { name: "Make results final" });
    await expect(make, "the box does not offer to make the results final").toBeVisible({ timeout: 30_000 });
    await expect(box.locator("[data-first-place]"), "the box asks about first place when nobody is first").toHaveCount(0);
    await expect(box.getByRole("button", { name: "Settled by a play-off?" }), "the box asks for a play-off nobody can have had").toHaveCount(0);
    await make.click();
    const status = async () => (await rf.prisma.event.findUniqueOrThrow({ where: { id: event.id } })).status;
    await expect.poll(status, { timeout: 30_000, message: "the results were not made final" }).toBe("completed");

    // 2. The organizer's board: the order the rounds gave, no place for anybody, and the reason.
    await page.goto(`/leaderboard?bust=${Date.now()}`);
    const overall = [p4, p1, p5, p2, p3, p6].map((p) => p.name);
    await expect
      .poll(async () => (await staffBoard(page)).map((r) => [r.name, r.place]), { timeout: 30_000, message: "the board gives somebody a place when nobody is first" })
      .toEqual(overall.map((n) => [n, NO_PLACE_ON_THE_TABLE]));
    expect((await staffBoard(page)).map((r) => r.gross), "the gross column is not the hand-worked 71, 72, 73, 74, 79, 80").toEqual(["71", "72", "73", "74", "79", "80"]);
    await expect(totalNote(page, `${p4.name} led after the rounds and then lost the final of Flight B, so nobody is first in the tournament.`), "the board does not say why nobody is first").toBeVisible();

    // 3. By flight: each flight's own final decides it.
    const byFlight = page.getByRole("radio", { name: "By flight" });
    await live(byFlight);
    await pressRadio(byFlight);
    await expect
      .poll(async () => (await staffFlight(page, "Flight A")).map((r) => [r.name, r.place]), { timeout: 30_000, message: "Flight A is not decided by its own final" })
      .toEqual([[p2.name, "1"], [p1.name, "2"], [p3.name, "3"]]);
    await expect
      .poll(async () => (await staffFlight(page, "Flight B")).map((r) => [r.name, r.place]), { timeout: 30_000, message: "Flight B is not decided by its own final" })
      .toEqual([[p5.name, "1"], [p4.name, "2"], [p6.name, "3"]]);

    // 4. The prize picker: each flight's winner list opens with its final's order; "First prize" is unnumbered; best gross is the rounds'.
    await page.goto(`/prizes?bust=${Date.now()}`);
    const optionsOf = async (category: string) => {
      const picker = page.getByLabel(`Winner of ${category}`).locator("visible=true");
      await expect(picker, `the winner list for ${category} is not drawn`).toBeEnabled({ timeout: 30_000 });
      return (await picker.locator("option").evaluateAll((os) => os.map((o) => o.textContent ?? ""))).map((t) => t.split(" · ")[0]);
    };
    await expect.poll(async () => (await optionsOf(categories[0])).filter((t) => /^\d+\. /.test(t)).slice(0, 3), { message: "Flight A's winner list is not its final's order" }).toEqual([`1. ${p2.name}`, `2. ${p1.name}`, `3. ${p3.name}`]);
    await expect.poll(async () => (await optionsOf(categories[1])).filter((t) => /^\d+\. /.test(t)).slice(0, 3), { message: "Flight B's winner list is not its final's order" }).toEqual([`1. ${p5.name}`, `2. ${p4.name}`, `3. ${p6.name}`]);
    expect((await optionsOf(categories[2])).filter((t) => /^\d+\. /.test(t)), "'First prize' numbers places when nobody is first").toEqual([]);
    // With no places to go by, the list is the alphabet, and everybody is in it.
    expect((await optionsOf(categories[2])).filter((t) => overall.includes(t)), "'First prize' does not list the whole field").toEqual([...overall].sort((a, b) => a.localeCompare(b)));
    await expect.poll(async () => (await optionsOf(categories[3])).filter((t) => /^\d+\. /.test(t)).slice(0, 3), { message: "Best gross is not the rounds' order" }).toEqual([`1. ${p4.name}`, `2. ${p1.name}`, `3. ${p5.name}`]);

    // 5. The report: nobody leads it, and each flight's winner says how the final was won.
    const report = await anon.newPage();
    watchPageErrors(report, errors, "public");
    const openReport = async () => {
      await report.goto(`/live/${event.shareToken}/report?bust=${Date.now()}`);
      await expect(report.locator(".fr-lead .fr-lead-line").first(), "the report's lead has not drawn").toBeVisible({ timeout: 30_000 });
      return report.locator(".fr-lead .fr-lead-line");
    };
    const lineOf = (lead: ReturnType<typeof report.locator>, name: string) => lead.filter({ has: report.locator(".fr-ln", { hasText: name }) });
    let lead = await openReport();
    await expect(report.locator(".fr-champ"), "the report names a champion when nobody is first").toHaveCount(0);
    await expect(lineOf(lead, p2.name).locator(".fr-lh").first(), "Flight A's winner is not said").toHaveText("won the final 3&2");
    await expect(lineOf(lead, p5.name).locator(".fr-lh").first(), "Flight B's winner is not said").toHaveText("won the final 2&1");

    // 6. The honours board: the committee's own choice, and nothing is written until somebody is named.
    await page.goto(`/series?bust=${Date.now()}`);
    const board = page.locator(".card", { has: page.locator(".card-title", { hasText: /^Honou?rs board$/ }) }).last();
    await expect(board, "the season screen has no honours board").toBeVisible({ timeout: 30_000 });
    const waiting = board.locator("div", { hasText: event.name }).filter({ has: page.getByRole("button", { name: "Put on the board" }) }).last();
    const choice = waiting.getByLabel(`Who has the title? ${event.name}`);
    await expect(choice, "the honours board does not ask who has the title").toBeVisible({ timeout: 30_000 });
    await expect(waiting.getByText("It does not give a prize or season points."), "the board does not say the title carries no prize").toBeVisible();
    const choices = (await choice.locator("option").evaluateAll((os) => os.map((o) => [o.textContent ?? "", (o as HTMLOptionElement).value])));
    expect(choices.map(([t]) => t).slice(0, 1), "the first choice is not the empty one").toEqual(["Choose a player"]);
    for (const n of overall) expect(choices.some(([t]) => t.includes(n)), `${n} cannot be given the title`).toBe(true);
    const entries = () => rf.prisma.honoursEntry.findMany({ where: { eventId: event.id } });
    await waiting.getByRole("button", { name: "Put on the board" }).click();
    await expect(board.locator(".form-error"), "pressing with nobody chosen does not say so").toHaveText("Choose who has the title.", { timeout: 20_000 });
    expect(await entries(), "an entry was written with nobody named").toEqual([]);

    // 7. Name Flight B's winner: one entry, in the committee's words.
    await live(choice);
    await choice.selectOption(choices.find(([t]) => t.includes(p5.name))![1]);
    await waiting.getByRole("button", { name: "Put on the board" }).click();
    await expect
      .poll(async () => (await entries()).map((e) => [e.playerId, e.note]), { timeout: 20_000, message: "the committee's choice was not stored" })
      .toEqual([[p5.id, "Named by the committee"]]);

    // 8. The report now leads with the named winner, and both flights are still there.
    lead = await openReport();
    const named = lead.filter({ has: report.locator(".fr-lh", { hasText: "Named by the committee" }) });
    await expect(named, "the report does not lead with the committee's choice").toHaveCount(1, { timeout: 30_000 });
    await expect(named.locator(".fr-lp")).toHaveText("Winner");
    await expect(named.locator(".fr-ln")).toHaveText(p5.name);
    await expect(lineOf(lead, p2.name).locator(".fr-lh").first(), "Flight A's winner is gone from the report").toHaveText("won the final 3&2");
    await expect(report.locator(".fr-lead").getByText("won the final 2&1"), "Flight B's winner is gone from the report").toBeVisible();

    // 9. The phone of the man who won Flight B: he is not ranked on the tournament, and his flight is said.
    const { session } = await rf.memberSession(event.id, `${mark}-p4@example.invalid`, p5.name);
    await rf.signInWith(phone, baseURL!, session, event.id);
    const me = await phone.newPage();
    watchPageErrors(me, errors, "player");
    await me.goto(`/me?bust=${Date.now()}`);
    const leaders = await leadersOnToday(me);
    await expect(leaders.getByText("Not ranked, you,"), "the winner of a flight is given a place when nobody is first").toBeVisible({ timeout: 30_000 });
    await expect(leaders.getByText(/Position \d/), "somebody is ranked on Today when nobody is first").toHaveCount(0);
    await me.goto(`/me/board?bust=${Date.now()}`);
    await expect.poll(async () => (await readList(me)).map(([n]) => n), { timeout: 30_000, message: "the player's Board is not in the rounds' order" }).toEqual(overall);
    expect((await readList(me)).every(([, place]) => !/\d/.test(place)), "the player's Board gives somebody a place when nobody is first").toBe(true);
    await me.goto(`/me?bust=${Date.now()}`);
    await leadersOnToday(me);
    // The order asks for his flight place on Today as well. Soft: the rest of the walk stands whether or not Today draws it.
    await expect.soft(me.getByText("1st in Flight B").first(), "Today does not say he is 1st in Flight B").toBeVisible({ timeout: 15_000 });
  } finally {
    await closeAll(anon, phone);
    await rf.dropClub(mark);
  }
  expect(errors, errors.join("\n")).toEqual([]);
});
