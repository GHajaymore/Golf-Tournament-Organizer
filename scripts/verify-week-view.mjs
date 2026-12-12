/**
 * Prove the weekly league sheet is right against a real database.
 *
 * The unit tests pin the movement arithmetic and the sidebar gating. Neither
 * asks the question a league secretary would: with two weeks of real cards in
 * a real event, does week 2 show the night's results, the table, and a player
 * who actually climbed?
 *
 * The fixture is built so the answer is knowable in advance — Verify One wins
 * week 1, Verify Two wins week 2 by enough to take the lead — so the movement
 * column can be checked against a fact rather than against itself.
 *
 * Everything created is named for the mark, so cleanup can only remove its own
 * rows: never the demo data, never a real event.
 */
import { runMark } from "./run-mark.mjs";
import { PrismaClient } from "@prisma/client";
import { createHmac, randomBytes } from "node:crypto";
import { signedInNow } from "./session-cookie.mjs";

/** When this run signed in: one moment, so a value signed in two places is the same value. */
const issued = Date.now();

const BASE = process.env.SMOKE_BASE_URL ?? "http://localhost:3100";
// Per worktree — a fixed mark lets one run's opening delete reach into a
// concurrent run's rows. See scripts/run-mark.mjs.
const MARK = runMark("zz-verify-week-view");
const prisma = new PrismaClient();

const made = {};
let failures = 0;

const stripComments = (html) => {
  let out = html;
  for (let prev = ""; prev !== out; ) {
    prev = out;
    out = out.replace(/<!--[\s\S]*?-->/g, "");
  }
  return out;
};

function check(label, html, needle, shouldContain = true) {
  const found = stripComments(html).includes(needle);
  const ok = found === shouldContain;
  if (!ok) failures += 1;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${label}: ${shouldContain ? "contains" : "omits"} "${needle}"`);
}

function assert(label, cond) {
  if (!cond) failures += 1;
  console.log(`  ${cond ? "ok  " : "FAIL"}  ${label}`);
}

/** 18 holes of the same score, so the totals are trivially predictable. */
const flat = (n) => JSON.stringify(new Array(18).fill(n));

async function main() {
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });

    const org = await prisma.organization.create({ data: { name: `${MARK}-club`, kind: "club" } });
    made.orgId = org.id;
    const event = await prisma.event.create({
      data: {
        name: `${MARK}-league`,
        organizationId: org.id,
        // "live", not "active" — the app never writes "active", and an unknown
        // status renders with the DRAFT label. See the note in e2e/fixture.mjs.
        status: "live",
        shape: "series",
        format: "stroke",
        dates: "May 2026",
        course: "",
        city: "Cincinnati, OH",
        address: "",
        regDeadline: "",
        shareToken: randomBytes(12).toString("hex"),
      },
    });
    made.eventId = event.id;

    // Two weeks, so there IS a previous week to have moved from.
    const week1 = await prisma.stage.create({
      data: { eventId: event.id, position: 0, description: "", type: "Stroke Play Round", format: "Stroke Play", holes: 18 },
    });
    const week2 = await prisma.stage.create({
      data: { eventId: event.id, position: 1, description: "", type: "Stroke Play Round", format: "Stroke Play", holes: 18 },
    });

    const players = [];
    for (const [i, name] of ["Verify One", "Verify Two"].entries()) {
      players.push(
        await prisma.player.create({
          data: {
            eventId: event.id, name, email: `${MARK}-p${i}@example.invalid`,
            handicap: 0, seed: i + 1, status: "confirmed",
          },
        }),
      );
    }
    const [one, two] = players;

    // Week 1: One shoots 72 (4s), Two shoots 90 (5s). One leads.
    // Week 2: One shoots 90, Two shoots 72 — enough that Two's TOTAL (162)
    // ties One's (162)... so make week 2 decisive instead: Two shoots 54 (3s).
    // Totals: One 72+90 = 162, Two 90+54 = 144. Two takes the lead.
    await prisma.scorecard.createMany({
      data: [
        { eventId: event.id, stageId: week1.id, playerId: one.id, strokes: flat(4) },
        { eventId: event.id, stageId: week1.id, playerId: two.id, strokes: flat(5) },
        { eventId: event.id, stageId: week2.id, playerId: one.id, strokes: flat(5) },
        { eventId: event.id, stageId: week2.id, playerId: two.id, strokes: flat(3) },
      ],
    });

    const user = await prisma.user.create({
      data: {
        email: `${MARK}@example.invalid`,
        name: "Verify Organizer",
        password: `${randomBytes(8).toString("hex")}:unusable`,
      },
    });
    made.userId = user.id;
    await prisma.account.create({
      data: { eventId: event.id, name: user.name, email: user.email, role: "admin" },
    });

    const secret = process.env.AUTH_SECRET ?? "dev-secret";
    const mac = createHmac("sha256", secret).update(signedInNow(user.id, issued)).digest("base64url");
    const cookie = `ng_session=${signedInNow(user.id, issued)}.${mac}`;

    const get = async (path) => {
      const res = await fetch(BASE + path, { headers: { cookie }, redirect: "follow" });
      return { status: res.status, html: stripComments(await res.text()) };
    };

    console.log(`Verifying against ${BASE}\n`);

    console.log("Week 2 — /week");
    const w2 = await get(`/week?round=${week2.id}`);
    console.log(`  status ${w2.status}`);
    if (w2.status !== 200) failures += 1;

    // All three parts of the night, on one page.
    check("results section", w2.html, "Results");
    check("standings section", w2.html, "Standings after this week");
    check("week selector", w2.html, "Week 1");
    check("names the round", w2.html, "Week 2");

    // The night itself: Two shot 54 and won week 2.
    check("winner's gross on the night", w2.html, ">54<");
    check("both players listed", w2.html, "Verify Two");

    // The movement column is the reason the screen exists. Two was 2nd after
    // week 1 and is 1st after week 2, so the page must say "up 1" somewhere.
    assert(
      "shows a climb for the player who took the lead",
      /up 1 place\b/.test(w2.html),
    );
    assert(
      "shows the matching drop for the player overtaken",
      /down 1 place\b/.test(w2.html),
    );

    console.log("\nWeek 1 — /week (nothing has moved yet)");
    const w1 = await get(`/week?round=${week1.id}`);
    console.log(`  status ${w1.status}`);
    if (w1.status !== 200) failures += 1;
    // Week one has no previous week, so no arrows and nobody flagged "new".
    assert("no movement claimed in week one", !/up \d+ place|down \d+ place/.test(w1.html));
    check("does not flag the whole field as new", w1.html, ">new<", false);

    // A hand-scored week, with real cards sitting in the database. The app
    // must refuse to rank them rather than quietly totalling them up — this
    // is the case that caught /week out when the manual format was added.
    console.log("\nA hand-scored week — the app must not rank it");
    const week3 = await prisma.stage.create({
      data: {
        eventId: event.id, position: 2, description: "",
        type: "Stroke Play Round", format: "Other (scored by hand)", holes: 18,
      },
    });
    await prisma.scorecard.createMany({
      data: [
        { eventId: event.id, stageId: week3.id, playerId: one.id, strokes: flat(4) },
        { eventId: event.id, stageId: week3.id, playerId: two.id, strokes: flat(6) },
      ],
    });
    const w3 = await get(`/week?round=${week3.id}`);
    console.log(`  status ${w3.status}`);
    if (w3.status !== 200) failures += 1;
    check("says who scores it", w3.html, "scored by hand");
    check("shows no results table", w3.html, "Standings after this week", false);
    // 4 x 18 = 72 would be One's total if it had been ranked anyway.
    assert("does not total the cards it was given", !/>72</.test(w3.html));

    /**
     * THE CLUB LEAGUE, AS A MEMBER SEES IT.
     *
     * An interclub league is a different competition from the player
     * standings above, and it lived only on Teams — a staff screen — so a
     * member could not see their club's meeting or the table at all. This
     * signs in as a PLAYER, which is the whole point: the section has to be
     * there for them, and the staff controls must not be.
     */
    console.log("\nThe club league — what a member sees on /week");
    const league = await prisma.event.create({
      data: {
        organizationId: org.id,
        name: `${MARK}-club-league`,
        status: "live", shape: "series", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
        leaguePoints: "holes-and-match", leagueMatchBonus: 2, leaguePairs: 1,
        customPars: flat(4),
        customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
        shareToken: randomBytes(12).toString("hex"),
        registrationToken: randomBytes(8).toString("hex"),
      },
    });
    made.leagueId = league.id;
    const lweek = await prisma.stage.create({
      data: {
        eventId: league.id, position: 0,
        type: "Round Robin", format: "Four-Ball", holes: 18,
        scoringBasis: "gross", handicapAllowance: 100,
      },
    });
    const carrier = await prisma.group.create({
      data: { eventId: league.id, stageId: lweek.id, isCarrier: true, name: "fixtures", position: 9 },
    });

    // Two clubs, one pair each. Alpha shoots 4s and Bravo 5s, so Alpha wins
    // every hole: ten counted holes (10&8) and the two-point bonus.
    const sides = [];
    let memberEmail = "";
    for (const [i, clubName] of ["Alpha GC", "Bravo GC"].entries()) {
      const club = await prisma.group.create({
        data: { eventId: league.id, name: clubName, position: i },
      });
      const side = await prisma.team.create({
        data: { eventId: league.id, stageId: lweek.id, clubGroupId: club.id, name: `${clubName} pair`, seed: 1 },
      });
      for (let k = 0; k < 2; k += 1) {
        const email = `${MARK}-lp${i}${k}@example.invalid`;
        if (!memberEmail) memberEmail = email;
        const pl = await prisma.player.create({
          data: {
            eventId: league.id, name: `${clubName} ${k + 1}`, email,
            handicap: 0, seed: 1, status: "confirmed", groupId: club.id,
          },
        });
        await prisma.teamMember.create({ data: { teamId: side.id, playerId: pl.id, position: k } });
        await prisma.teamScorecard.create({
          data: {
            eventId: league.id, stageId: lweek.id, teamId: side.id, playerId: pl.id,
            strokes: flat(i === 0 ? 4 : 5),
          },
        });
      }
      sides.push(side.id);
    }
    await prisma.match.create({
      data: {
        eventId: league.id, stageId: lweek.id, groupId: carrier.id, round: 1,
        playerAId: "", playerBId: "",
        teamAId: sides[0], teamBId: sides[1],
        holes: JSON.stringify(new Array(18).fill(null)),
      },
    });

    // A MEMBER, not an organizer: a player account on the league event.
    const member = await prisma.user.create({
      data: { email: memberEmail, name: "Alpha One", password: `${randomBytes(8).toString("hex")}:unusable` },
    });
    made.memberId = member.id;
    await prisma.account.create({
      data: { eventId: league.id, name: member.name, email: memberEmail, role: "player" },
    });
    const sign = (v) => `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
    const asMember = `ng_session=${sign(signedInNow(member.id))}; ng_active_event=${sign(league.id)}`;
    const lw = await fetch(`${BASE}/week?round=${lweek.id}`, {
      headers: { cookie: asMember },
      redirect: "follow",
    });
    const lhtml = stripComments(await lw.text());
    console.log(`  status ${lw.status}`);
    if (lw.status !== 200) failures += 1;

    check("the league section", lhtml, "Clubs and meetings");
    check("this week's meeting", lhtml, "Alpha GC v Bravo GC");
    check("the league table", lhtml, "League table");
    // The winning club wins every hole, so the match is over on the 10th (10 up, 8 to play: 10&8) and ten
    // holes count (Rule 3.2a(3)): 10 holes + the 2-point bonus = 12.00, and the loser on nothing.
    check("the meeting's points", lhtml, "12.00");
    check("what ordered the table", lhtml, "Ranked on points");

    // Read-only: nominating, drawing and the settings belong to staff.
    check("no team sheet for a member", lhtml, "Nominate pair", false);
    check("no draw button for a member", lhtml, "Draw this week", false);
    check("no league settings for a member", lhtml, "League settings", false);

    console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) FAILED.`}`);
  } finally {
    if (made.eventId) await prisma.event.deleteMany({ where: { id: made.eventId } });
    if (made.leagueId) await prisma.event.deleteMany({ where: { id: made.leagueId } });
    if (made.userId) await prisma.user.deleteMany({ where: { id: made.userId } });
    if (made.memberId) await prisma.user.deleteMany({ where: { id: made.memberId } });
    if (made.orgId) await prisma.organization.deleteMany({ where: { id: made.orgId } });
    await prisma.$disconnect();
    console.log("Fixtures removed.");
  }
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
