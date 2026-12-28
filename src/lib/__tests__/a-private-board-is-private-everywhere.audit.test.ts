import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { PrismaClient } from "@prisma/client";

/**
 * A PRIVATE BOARD IS PRIVATE ON EVERY SCREEN (14 Dec 2026), read as the people in the event.
 *
 * One finished round, gross, par 72, worked by hand: Ann 71 (a 3 at the 1st), Ben 72, Cal 73 (a 3 at the 2nd, two bogeys),
 * Dee 74 (two bogeys). Two flights: Ann and Ben in A, Cal and Dee in B. So Ann is 1st, Ben 2nd, and Cal is 3rd and 1st in B.
 *
 * The money: low gross over the field, $10 each: Ann's, +$30. Skins over the field, $10 each, gross: Ann takes the 1st and Cal
 * the 2nd, the rest are halved, so $20 a skin: Ann and Cal +$10, Ben and Dee -$10. And Group 2's own low gross, $5 each, Cal
 * from Dee: Ann and Ben are not in it. Cal won the closest to the pin.
 *
 * Every case is asked twice, held and published, so a screen that shows nobody anything cannot pass.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: (...a: unknown[]) => unknown) => f }));

const { loadEventState } = await import("@/lib/services/tournament");
const { meFor } = await import("@/lib/services/me");
const { moneyShownTo, roundMoneyShownTo, gamesShownTo, potsHeldFromPlayers, POTS_HELD_FROM_PLAYERS } = await import("@/lib/services/money-shown");
const { reportAudienceFor, reportFor } = await import("@/lib/services/event-report");
const { PublicContests } = await import("@/components/PublicContests");
const { NAME_WITHHELD } = await import("@/lib/domain/report-settings");
const { BOARD_POTS_WAIT, potsWaitForResults } = await import("@/lib/domain/money-layout");

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-PRIVATEBOARD";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
const PARS = new Array(18).fill(4);
const CARDS: Record<string, number[]> = {
  Ann: PARS.map((p, i) => (i === 0 ? 3 : p)),
  Ben: PARS,
  Cal: PARS.map((p, i) => (i === 1 ? 3 : i === 2 || i === 3 ? 5 : p)),
  Dee: PARS.map((p, i) => (i === 2 || i === 3 ? 5 : p)),
};
const WHO = ["Ann", "Ben", "Cal", "Dee"] as const;
type Who = (typeof WHO)[number];

let eventId = "";
const id = {} as Record<Who, string>;
let sheet = "";

const player = (who: Who | "Nobody") => ({ email: at(who), name: who, role: "player" as const, viewRole: "player" as const });
const staff = { email: at("secretary"), name: "Rowan", role: "admin" as const, viewRole: "admin" as const };
const publish = (to: "staff" | "participants" | "public") => prisma.event.update({ where: { id: eventId }, data: { leaderboardVisibility: to } });
/** Everybody's name but this one's, as the rows hold them. */
const others = (who: Who) => WHO.filter((w) => w !== who).map((w) => `${TAG} ${w}`);
const namesIn = (value: unknown, names: readonly string[]) => names.filter((n) => JSON.stringify(value).includes(n));

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} medal`, status: "completed", launchedAt: new Date(), shape: "single", format: "stroke", moneyMode: "split",
      dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${Date.now()}`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), leaderboardVisibility: "staff",
    },
  });
  eventId = event.id;
  const flights = [
    await prisma.group.create({ data: { eventId, name: "Flight A", position: 0 } }),
    await prisma.group.create({ data: { eventId, name: "Flight B", position: 1 } }),
  ];
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", closedAt: new Date(), teeSheetPublished: true },
  });
  for (const [i, who] of WHO.entries()) {
    id[who] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${who}`, email: at(who), seed: i + 1, status: "confirmed", groupId: flights[i < 2 ? 0 : 1].id } })).id;
    await prisma.scorecard.create({ data: { eventId, stageId: stage.id, playerId: id[who], strokes: JSON.stringify(CARDS[who]), status: "certified" } });
  }
  sheet = JSON.stringify({
    savedAt: new Date().toISOString(),
    startType: "tee",
    groups: [
      { name: "Group 1", startHole: 1, time: "9:00 AM", playerIds: [id.Ann, id.Ben] },
      { name: "Group 2", startHole: 1, time: "9:08 AM", playerIds: [id.Cal, id.Dee] },
    ],
  });
  await prisma.stage.update({ where: { id: stage.id }, data: { teeSheet: sheet } });
  await prisma.sideGame.create({ data: { eventId, stageId: stage.id, kind: "low-gross", buyInCents: 1000, entryMode: "opt-out" } });
  await prisma.sideGame.create({ data: { eventId, stageId: stage.id, kind: "low-gross", buyInCents: 500, entryMode: "opt-out", groupKey: "Group 2" } });
  const skins = await prisma.skinsPot.create({ data: { eventId, stageId: stage.id, buyInCents: 1000, net: false } });
  await prisma.skinsEntry.createMany({ data: WHO.map((w) => ({ potId: skins.id, playerId: id[w], confirmed: true })) });
  const pin = await prisma.contest.create({ data: { eventId, stageId: stage.id, kind: "closest-pin", name: "", hole: 7 } });
  await prisma.contestEntry.create({ data: { contestId: pin.id, playerId: id.Cal, won: true } });
});

beforeEach(async () => {
  await publish("staff");
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a player's own standing", () => {
  it("held: no place, over all or in the flight, and his own score is still his", async () => {
    const state = (await loadEventState(eventId))!;
    for (const who of WHO) {
      const { standing } = await meFor(state, player(who));
      expect(standing, who).toMatchObject({ held: true, position: "", flightPlace: "", rank: 0 });
      expect(standing!.thru, `${who} has lost his own holes`).toBe(18);
    }
    // An address on its own is a player too: the answer that shows less.
    expect((await meFor(state, at("Ann"))).standing?.position).toBe("");
  });

  it("CONTROL: published, the same four players read 1 to 4, and their place in the flight", async () => {
    await publish("participants");
    const state = (await loadEventState(eventId))!;
    const read = [];
    for (const who of WHO) read.push((await meFor(state, player(who))).standing);
    expect(read.map((s) => s!.position)).toEqual(["1", "2", "3", "4"]);
    expect(read.map((s) => s!.flightPlace)).toEqual(["1st in Flight A", "2nd in Flight A", "1st in Flight B", "2nd in Flight B"]);
    expect(read.every((s) => !s!.held)).toBe(true);
  });

  it("CONTROL: an organizer who plays in it reads their own place while it is held from the field", async () => {
    const state = (await loadEventState(eventId))!;
    expect((await meFor(state, { ...player("Ben"), role: "admin", viewRole: "admin" } as Parameters<typeof meFor>[1])).standing?.position).toBe("2");
  });
});

describe("what the pots paid", () => {
  it("held: a pot the standings settle waits for them, for its winner too, and nobody else is named", async () => {
    for (const who of WHO) {
      const view = await moneyShownTo(player(who), eventId);
      expect(view.heldPots, who).toBe(1);
      expect(view.standing.map((s) => s.name), `${who} is shown somebody else's balance`).toEqual([`${TAG} ${who}`]);
      // Worked out over the games, who pays whom would name who is up.
      expect(view.transfers).toEqual([]);
      expect(view.payeesHeld).toBe(true);
      expect(view.contests.map((c) => c.winners)).toEqual([who === "Cal" ? [`${TAG} Cal`] : []]);
      expect(view.contests[0].winnersHeld).toBe(true);
      const rounds = await roundMoneyShownTo(player(who), eventId);
      expect(namesIn([rounds.rounds.map((r) => r.standing), rounds.outingStanding], others(who)), who).toEqual([]);
      expect(rounds.heldPots).toBe(1);
    }
    // His own won and lost on the holes is his: Ann's skin, and not the low gross she has also won.
    expect((await moneyShownTo(player("Ann"), eventId)).gamesCents).toBe(1000);
    expect((await moneyShownTo(player("Ben"), eventId)).gamesCents).toBe(-1000);
  });

  it("held: a payment says what changed hands, and what was owed then waits with the pots it was worked out over", async () => {
    // Ben owed Ann $20 over all of it, and handed over $5.
    const paid = await prisma.settlement.create({ data: { eventId, fromPlayerId: id.Ben, toPlayerId: id.Ann, cents: 500, owedCents: 2000, recordedBy: "Rowan" } });
    const line = async (who: Parameters<typeof moneyShownTo>[0]) => (await moneyShownTo(who, eventId)).settlements.find((s) => s.id === paid.id);
    try {
      for (const who of ["Ann", "Ben"] as const) expect(await line(player(who)), who).toMatchObject({ cents: 500, owedCents: null, clearedItsDebt: null });
      expect(await line(player("Cal")), "somebody else's payment").toBeUndefined();
      expect(await line(staff), "the staff settle from the whole record").toMatchObject({ cents: 500, owedCents: 2000, clearedItsDebt: false });
      await publish("participants");
      expect(await line(player("Ben")), "CONTROL: published, the same line says it").toMatchObject({ cents: 500, owedCents: 2000, clearedItsDebt: false });
    } finally {
      await prisma.settlement.delete({ where: { id: paid.id } });
    }
  });

  it("the staff settle from all of it, and are told the players are not shown it", async () => {
    const view = await moneyShownTo(staff, eventId);
    expect(view.standing.map((s) => [s.name, s.netCents]).sort()).toEqual([
      [`${TAG} Ann`, 4000],
      [`${TAG} Ben`, -2000],
      [`${TAG} Cal`, 500],
      [`${TAG} Dee`, -2500],
    ]);
    expect(view.transfers.length).toBeGreaterThan(0);
    expect(view.heldPots).toBe(0);
    expect(await potsHeldFromPlayers(eventId)).toBe(true);
    expect(POTS_HELD_FROM_PLAYERS).toBe("Players can't see who won these pots until you publish the standings.");
  });

  it("published: every pot is there by itself, and each player still reads his own who-owes-whom", async () => {
    await publish("participants");
    const ann = await moneyShownTo(player("Ann"), eventId);
    expect(ann.heldPots).toBe(0);
    expect(ann.gamesCents).toBe(4000);
    expect(ann.standing).toEqual([{ playerId: id.Ann, name: `${TAG} Ann`, netCents: 4000 }]);
    expect(ann.transfers.length).toBeGreaterThan(0);
    expect(ann.transfers.every((t) => t.fromPlayerId === id.Ann || t.toPlayerId === id.Ann), "somebody else's payment is listed").toBe(true);
    expect(ann.contests[0].winners).toEqual([`${TAG} Cal`]);
    const rounds = await roundMoneyShownTo(player("Ann"), eventId);
    // Cal is level over the two games Ann is shown, so it is Ben's line that says the round names the field again.
    expect(namesIn(rounds.rounds[0].standing, [`${TAG} Ben`]), "an open round does not say how its games came out").toHaveLength(1);
    expect(await potsHeldFromPlayers(eventId)).toBe(false);
  });

  it("the sentences a player and the staff read", () => {
    expect(BOARD_POTS_WAIT).toBe("Low gross and low net are announced when the organizer publishes the results.");
    expect(potsWaitForResults(3)).toBe("Not final. 3 pots wait for the results.");
    expect(potsWaitForResults(1)).toBe("Not final. 1 pot waits for the results.");
    expect(potsWaitForResults(0)).toBe("");
  });
});

describe("another group's game", () => {
  it("is shown to the players in it and to the staff, and to nobody else, with no count of it", async () => {
    await publish("participants");
    const kinds = async (who: Who) => (await moneyShownTo(player(who), eventId)).sideGames.length;
    // The field's low gross and the field's skins; and for Group 2, their own besides.
    expect(await Promise.all(WHO.map(kinds))).toEqual([2, 2, 3, 3]);
    expect((await moneyShownTo(staff, eventId)).sideGames).toHaveLength(3);
    // An organizer looking at the player's side is shown what a player is.
    expect((await moneyShownTo({ ...staff, email: at("Ann"), viewRole: "player" }, eventId)).sideGames).toHaveLength(2);

    const group2 = { groupKey: "Group 2", entryMode: "opt-out", entrantIds: [] as string[], agreedWith: [] as string[] };
    const fieldIds = WHO.map((w) => id[w]);
    for (const [viewer, sees] of [[player("Ann"), false], [player("Cal"), true], [player("Nobody"), false], [staff, true]] as const) {
      const games = await gamesShownTo(viewer, eventId, sheet, fieldIds);
      expect(games.shows(group2), viewer.email).toBe(sees);
      expect(games.shows({ ...group2, groupKey: "" }), "the field's own pot").toBe(true);
    }
    // Asked into it, he is shown it: his name is on it.
    const ann = await gamesShownTo(player("Ann"), eventId, sheet, fieldIds);
    expect(ann.shows({ ...group2, entryMode: "opt-in", entrantIds: [id.Ann] })).toBe(true);
  });
});

describe("the final report", () => {
  it("held: a player has no copy of it, asked by address or handed the player's own audience", async () => {
    expect(await reportAudienceFor(eventId, { email: at("Ann"), staff: false })).toEqual({ kind: "nobody" });
    expect(await reportFor(eventId, { kind: "player", email: at("Ann") })).toBeNull();
    expect(await reportFor(eventId, { kind: "nobody" })).toBeNull();
    // CONTROL: the staff's copy is there.
    expect(await reportFor(eventId, { kind: "staff", email: staff.email })).not.toBeNull();
  });

  it("published: it opens by itself, with his own line and his own payments", async () => {
    await publish("participants");
    const audience = await reportAudienceFor(eventId, { email: at("Ann"), staff: false });
    expect(audience).toEqual({ kind: "player", email: at("Ann") });
    const found = await reportFor(eventId, audience);
    if (found?.kind !== "event") throw new Error("a medal has an event report");
    const his = found.report.standing ?? [];
    expect(his.map((s) => s.name)).toEqual([`${TAG} Ann`]);
    const whole = await reportFor(eventId, { kind: "staff", email: staff.email });
    if (whole?.kind !== "event") throw new Error("a medal has an event report");
    expect(whole.report.standing?.length, "CONTROL: the staff's copy has everybody").toBe(4);
  });

  it("published: the players' copy is for the field and for those who have left it, not for an entry not yet in it", async () => {
    await publish("participants");
    const copyFor = async (status: string, isStaff = false) => {
      await prisma.player.update({ where: { id: id.Ben }, data: { status } });
      return (await reportAudienceFor(eventId, { email: at("Ben"), staff: isStaff })).kind;
    };
    try {
      for (const status of ["confirmed", "withdrawn", "disqualified"]) expect(await copyFor(status), status).toBe("player");
      for (const status of ["pending", "waitlisted"]) expect(await copyFor(status), status).toBe("public");
      expect(await copyFor("pending", true), "the staff's copy is not asked of an entry").toBe("staff");
    } finally {
      await prisma.player.update({ where: { id: id.Ben }, data: { status: "confirmed" } });
    }
  });
});

describe("a public page", () => {
  it("names no contest winner who asked not to be named", async () => {
    await publish("public");
    const html = async () => renderToStaticMarkup((await PublicContests({ eventId, stageId: null })) as ReactElement);
    expect(await html(), "CONTROL: a winner who did not ask is named").toContain(`${TAG} Cal`);
    await prisma.player.update({ where: { id: id.Cal }, data: { publicNameWithheld: true } });
    try {
      const withheld = await html();
      expect(withheld).not.toContain(`${TAG} Cal`);
      expect(withheld).toContain(NAME_WITHHELD);
    } finally {
      await prisma.player.update({ where: { id: id.Cal }, data: { publicNameWithheld: false } });
    }
  });
});
