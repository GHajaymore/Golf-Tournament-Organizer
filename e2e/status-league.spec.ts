import { test, expect } from "./coverage";
import { watchPageErrors } from "./page-errors";
import { expectTournamentSays } from "./expect-tournament-says";
import { statusFixture, cardsIn, dayFromNow, prisma } from "./status-fixture";
import { pressComplete, pressReopen } from "./end-early";
import { END_EARLY } from "../src/lib/domain/lifecycle-track";
import { openEntries, fillLateEntrant } from "./status-late-entrant";
import { trackDrawn } from "./console/track";
import { live } from "./live";

/**
 * A LATE ENTRANT IN A LEAGUE (PR 9c; `field-change.ts`, `LIVE_BY_NATURE`): TAKEN. A league's members
 * come and go through the season, so the late-entry window never closes on a first card or a tee time
 * (the banner names no closing time), and no flight is asked of them: nobody is flagged "in no flight"
 * (a league is not in `UNPLACED_FLAG_FAMILIES`). It is not a step: the tournament is still Live.
 */
const LATE = "Idris Calloway";

/**
 * A LEAGUE'S WEEKS, AS THE STATE MACHINE READS THEM (PR 3: J08, and a league
 * by its KIND).
 *
 * Golf Pro Q4: only the NEXT unplayed week needs a day or a deadline. Inter-club
 * weeks are arranged by captains within a window, so a league with Week 1
 * dated and the rest to come is set up — its Rounds step used to stay open
 * until every week had a day. Later weeks are named in the launch dialog, and
 * once the season is live the next undated week is the next thing to do.
 *
 * A league by its kind: this one asks a weekly sign-up (attendance "In unless
 * they opt out" — weekly-league attendance). The CONTROL is the same three
 * rounds with everyone playing every round: a three-round medal, not a league,
 * whose undated rounds are open on the rail (a 54-hole championship with an
 * undated Round 2 is not set up) and only warn.
 *
 * And on through the season (J13): launched with week 1 to play (live, Complete
 * refused), every week closed (Play over), completed, and reopened by the press —
 * with what Rounds & formats says is locked at each (`lock`).
 *
 * Its own throwaway club (`zz-status-league-*`), never the shared league
 * fixture, which every other league spec reads and none may write.
 */

test("a league needs only its next week dated, and a medal of the same rounds is not a league (J08)", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(480_000);
  const errors: string[] = [];
  const start = dayFromNow(7);
  const f = await statusFixture(browser, baseURL, testInfo, {
    family: "league",
    // The late entry is typed and saved on Entries: a save spec blocks the service worker.
    saves: true,
    event: { dates: "Autumn league", startOn: start, endOn: dayFromNow(21), attendanceMode: "opt-out" },
    rounds: [
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: "" },
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: "" },
      { type: "Stroke Play Round", format: "Stroke Play", playedOn: "" },
    ],
  });
  try {
    const page = await f.ctx.newPage();
    watchPageErrors(page, errors);

    // The next week has no day: that holds — the one date a league must have.
    await expectTournamentSays(page, {
      chip: "Setting up",
      lock: "open",
      nextAction: "Publish to players",
      refused: {
        because: "Week 1 has no day and no deadline, so nobody knows when to play it.",
        wayOut: { says: "Open Rounds & formats", href: "/stages" },
      },
      setup: { holds: "Rounds & formats", done: 3, of: 5 },
      part: "Set up",
    });

    // Week 1 dated, weeks 2 and 3 not: the Rounds step is DONE, and nothing holds (J08).
    await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { playedOn: start } });
    await expectTournamentSays(page, {
      chip: "Setting up",
      lock: "open",
      nextAction: "Publish to players",
      refused: null,
      setup: { ready: true, done: 4, of: 5, optional: ["Flights"] },
      home: { text: "ready to publish", action: "Publish to players" },
      part: "Set up",
    });
    // On the track on Home (the set-up rail is deleted, B5): Rounds & formats reads Done though later weeks have no day yet.
    const rounds = (await trackDrawn(page)).stops("setup").filter({ hasText: "Rounds & formats" });
    await expect(rounds, "the Rounds step is still open for later weeks").toHaveAttribute("data-state", "done");

    // The CONTROL: the same rounds with everyone in every round are a three-round medal.
    await prisma.event.update({ where: { id: f.eventId }, data: { attendanceMode: "everyone" } });
    await expectTournamentSays(page, {
      chip: "Setting up",
      lock: "open",
      nextAction: "Publish to players",
      refused: null,
      setup: { ready: true, done: 3, of: 5, optional: ["Rounds & formats", "Flights"] },
      home: { text: "ready to publish", action: "Publish to players" },
      part: "Set up",
    });
    await prisma.event.update({ where: { id: f.eventId }, data: { attendanceMode: "opt-out" } });

    // The launch dialog names the later weeks — never "some rounds" — and launching is not held.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await live(page.getByRole("button", { name: "Publish to players" }).first(), "Publish to players");
    await page.getByRole("button", { name: "Publish to players" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("region", { name: "Still open" })).toContainText(
      "Week 2 and Week 3 have no day or deadline yet. Only the next week needs one now; give the others theirs as the season goes.",
      { timeout: 15_000 },
    );
    await dialog.getByRole("button", { name: "Publish to players" }).click();
    await expect.poll(f.status, { timeout: 20_000, message: "the press did not launch it" }).toBe("live");

    // Launched, week 1 still to play (J13): live, locked by the launch, and nothing to complete yet.
    await expectTournamentSays(page, {
      chip: "Live",
      lock: "live",
      chipDetail: null,
      nextAction: END_EARLY,
      refused: { because: "Nothing has been scored yet", wayOut: { says: "Open Score entry", href: "/entry" } },
      home: null,
    });

    // A late entrant (PR 9c): taken, as a member who joins the season, with nothing said about a flight.
    // The season has ONE flight with the six in it, so a flagged "in no flight" is possible at all: without
    // a flight `flagsUnplaced` is false whatever the family, and the check below could never fail.
    const flight = await prisma.group.create({ data: { eventId: f.eventId, name: "zz Flight A", position: 0 } });
    await prisma.player.updateMany({ where: { id: { in: f.playerIds } }, data: { groupId: flight.id } });
    await openEntries(page);
    await expect(page.getByText("You can withdraw a player, put one back or add a late entry.", { exact: false }).first()).toBeVisible();
    expect(await prisma.player.count({ where: { eventId: f.eventId } })).toBe(6);
    await fillLateEntrant(page, f, LATE);
    const add = page.getByRole("button", { name: "Add late entry" });
    await expect(add, "a late entry is refused in a league").toBeEnabled();
    await add.click();
    await expect
      .poll(async () => (await prisma.player.findFirst({ where: { eventId: f.eventId, name: LATE }, select: { status: true, groupId: true } })) ?? null, {
        timeout: 20_000,
        message: "the late entry was not taken",
      })
      .toEqual({ status: "confirmed", groupId: null });
    await openEntries(page);
    await expect(page.getByTestId("unplaced-flag"), "a league flags a late entrant as in no flight").toHaveCount(0);
    // Not a step: the same tournament, asking for the same thing.
    expect(await f.status()).toBe("live");
    await expectTournamentSays(page, {
      chip: "Live",
      lock: "live",
      chipDetail: null,
      nextAction: END_EARLY,
      refused: { because: "Nothing has been scored yet", wayOut: { says: "Open Score entry", href: "/entry" } },
      home: null,
    });

    // Week 1 played and closed: the next week has no day, so setting it is the next thing to do.
    await cardsIn(f, f.stageIds[0]);
    await prisma.stage.update({ where: { id: f.stageIds[0] }, data: { closedAt: new Date() } });
    await expectTournamentSays(page, { chip: "Live", lock: "live", nextAction: "Set Week 2’s day", refused: null, setup: null });
    // Live by nature: a first card is in and a week is closed, and a late entry is still open.
    await openEntries(page);
    await fillLateEntrant(page, f, "Orla Venn");
    await expect(page.getByRole("button", { name: "Add late entry" }), "a league closed its late entries on a first card").toBeEnabled();
    // `setup: null` ends that helper on Tournament details (it checks the rail is gone), so the
    // status card's link is read back on the dashboard, where the card is drawn. The card presses the
    // tournament's one job (`tournamentJob`, B03), which opens the round concerned on Rounds & formats.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await expect(
      page.locator(".card").filter({ has: page.locator(".card-kicker", { hasText: "Tournament status" }) }).getByRole("link", { name: "Set Week 2’s day" }),
    ).toHaveAttribute("href", `/stages?round=${f.stageIds[1]}`);

    // THE REST OF THE SEASON (J13): weeks 2 and 3 given their days, played and closed — every
    // week closed is a league's play over, and Complete is the button.
    for (const [i, days] of [[1, 14], [2, 21]] as const) {
      await prisma.stage.update({ where: { id: f.stageIds[i] }, data: { playedOn: dayFromNow(days) } });
      await cardsIn(f, f.stageIds[i]);
      await prisma.stage.update({ where: { id: f.stageIds[i] }, data: { closedAt: new Date() } });
    }
    const over = {
      chip: "Play over",
      lock: "live",
      chipDetail: "Every round closed · results not released",
      home: { text: "Every round closed · results not released", action: "Make results final" },
      nextAction: "Make results final",
      refused: null,
    } as const;
    await expectTournamentSays(page, over);

    // Completed, then reopened by the press: the weeks are still closed, so play is over again.
    await page.goto(`/dashboard?bust=${Date.now()}`);
    await pressComplete(page);
    await page.getByRole("alertdialog").getByRole("button", { name: /^(Make results final|Complete anyway|Complete it)$/ }).click();
    await expect.poll(f.status, { timeout: 20_000, message: "Complete did not complete it" }).toBe("completed");
    await expectTournamentSays(page, { chip: "Completed", lock: "completed", chipDetail: null, nextAction: "Reopen tournament", refused: null, home: null });
    await pressReopen(page);
    await expect.poll(f.status, { timeout: 20_000, message: "Reopen did not reopen it" }).toBe("live");
    await expectTournamentSays(page, over);
    expect(errors).toEqual([]);
  } finally {
    await f.done();
    await prisma.$disconnect();
  }
});
