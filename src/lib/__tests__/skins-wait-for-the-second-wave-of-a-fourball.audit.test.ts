import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * QS4: A FOUR-BALL'S SKINS POT WAITS FOR THE SECOND WAVE (final only, never live).
 *
 * `waitingToStart` in `services/skins-pot.ts` holds a pot while an entrant has
 * not teed off: any of them can still halve the skin somebody holds. It excused
 * every format with SIDES, on the reasoning that a side files one card for
 * several players. That is true only of a SINGLE ball (foursomes, greensomes,
 * scramble: `sharesOneCard`). Four-ball, best ball and shamble file one card PER
 * PLAYER, so in a two-wave four-ball the pot settled ("Bea pays Ann") as soon as
 * the morning wave was in, with the afternoon four still in the clubhouse.
 *
 * Eight invented players, four sides of two, a $10 gross skins pot ($80).
 * Worked by hand: Ann birdies the 1st, everybody else is level par everywhere.
 *   morning (Ann, Bea, Cat, Dot) in, afternoon (Eve, Fay, Gus, Hal) not started:
 *     any afternoon player can still birdie the 1st, so nothing is settled.
 *   every card in: Ann's 1st is the only skin; she takes $80, +$70; the rest -$10. SAID AT THE CLOSE, not before: a side's
 *     stroke-play card is returned when the round is closed (Golf Product Lead, 24 Dec 2026), so until then a partner can
 *     still correct his own ball and the pot is provisional, waiting for the close and no longer for a player.
 *   round CLOSED with the afternoon blank: a blank is no score, Ann still +$70.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/skins-wait-for-the-second-wave-of-a-fourball.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-audit-qs4-second-wave";
const PARS = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];
const NAMES = ["Ann", "Bea", "Cat", "Dot", "Eve", "Fay", "Gus", "Hal"] as const;
const ANN_CARD = PARS.map((p, i) => (i === 0 ? p - 1 : p));
const LEVEL = PARS.slice();

vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { skinsPotFor } = await import("@/lib/services/skins-pot");
const { moneyFor } = await import("@/lib/services/expenses");

let organizationId = "";
const email = (name: string, eventNo: number) => `${TAG}.${eventNo}.${name}@example.invalid`.toLowerCase();

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  organizationId = org.id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

let made = 0;

/** A round of `format`: eight entrants in a $10 field pot, four sides of two (Ann+Bea, Cat+Dot, Eve+Fay, Gus+Hal). */
async function aRound(format: string) {
  const n = ++made;
  const event = await prisma.event.create({
    data: {
      organizationId,
      name: `${TAG} ${format} ${n}`,
      status: "live",
      shape: "single",
      moneyMode: "split",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${n}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format, holes: 18, scoringBasis: "gross" },
  });
  const players: { id: string; name: string; email: string }[] = [];
  for (const [i, name] of NAMES.entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} ${name}`, email: email(name, n), seed: i + 1, status: "confirmed", handicap: 0 },
    });
    players.push({ id: p.id, name, email: email(name, n) });
  }
  const teams: string[] = [];
  for (let t = 0; t < 4; t++) {
    const team = await prisma.team.create({ data: { eventId: event.id, stageId: stage.id, name: `${TAG} side ${t + 1}`, seed: t + 1 } });
    await prisma.teamMember.createMany({
      data: [0, 1].map((k) => ({ teamId: team.id, playerId: players[t * 2 + k].id, position: k })),
    });
    teams.push(team.id);
  }
  const pot = await prisma.skinsPot.create({ data: { eventId: event.id, stageId: stage.id, buyInCents: 1000, net: false } });
  await prisma.skinsEntry.createMany({ data: players.map((p) => ({ potId: pot.id, playerId: p.id, confirmed: true })) });
  return { eventId: event.id, stageId: stage.id, players, teams };
}
type Round = Awaited<ReturnType<typeof aRound>>;

/** One card PER PLAYER, as four-ball, best ball and shamble store them, for players [from, to). */
async function playerCards(r: Round, from: number, to: number) {
  await prisma.teamScorecard.createMany({
    data: r.players.slice(from, to).map((p, k) => ({
      eventId: r.eventId,
      stageId: r.stageId,
      teamId: r.teams[Math.floor((from + k) / 2)],
      playerId: p.id,
      strokes: JSON.stringify(from + k === 0 ? ANN_CARD : LEVEL),
    })),
  });
}

const MORNING = [0, 4] as const;
const AFTERNOON = [4, 8] as const;
const pot = (r: Round) => skinsPotFor(r.eventId, r.stageId, false, "full", "");
const closeRound = (r: Round) => prisma.stage.update({ where: { id: r.stageId }, data: { closedAt: new Date() } });
const games = async (r: Round, name: string) => (await moneyFor(r.eventId, r.players.find((p) => p.name === name)!.email)).gamesCents;

describe.each(["Four-Ball", "Best Ball", "Shamble"])("a %s field pot in two waves", (format) => {
  it("(a) morning cards in, afternoon not started: provisional, and nobody is named as paying", async () => {
    const r = await aRound(format);
    await playerCards(r, ...MORNING);
    const view = await pot(r);
    expect(view?.result?.provisional, "four entrants have not teed off and can still halve the 1st").toBe(true);
    expect(view?.transfers, "no settle-up list while the pot can change").toEqual([]);
    // The sink: the ledger shows no money for anybody in a pot that can still change.
    expect(await games(r, "Ann")).toBe(0);
    expect(await games(r, "Bea")).toBe(0);
    expect(await games(r, "Eve")).toBe(0);
  });

  it("(b) afternoon cards in: it waits only for the close, and then settles: Ann's birdie is the one skin", async () => {
    const r = await aRound(format);
    await playerCards(r, ...MORNING);
    expect((await pot(r))?.finalAtTheClose, "the afternoon is still to play").toBe(false);
    await playerCards(r, ...AFTERNOON);
    const open = await pot(r);
    expect(open, "every hole is in, and a side's card is returned at the close").toMatchObject({
      result: { provisional: true, shares: [] }, finalAtTheClose: true, cardsNotReturned: false, transfers: [],
    });
    expect(await games(r, "Ann"), "paid on cards that can still be corrected").toBe(0);
    await closeRound(r);
    const view = await pot(r);
    expect(view?.result?.provisional).toBe(false);
    const share = (name: string) => view!.result!.shares.find((s) => s.playerId === r.players.find((p) => p.name === name)!.id)?.netCents;
    expect(share("Ann")).toBe(7000);
    expect(share("Hal")).toBe(-1000);
    expect(view!.transfers.length).toBeGreaterThan(0);
    expect(await games(r, "Ann")).toBe(7000);
  });

  it("(d) the round closed with the afternoon blank: a blank is no score, so it still settles", async () => {
    const r = await aRound(format);
    await playerCards(r, ...MORNING);
    await prisma.stage.update({ where: { id: r.stageId }, data: { closedAt: new Date() } });
    const view = await pot(r);
    expect(view?.result?.provisional).toBe(false);
    expect(view?.holes.find((h) => h.hole === 1)?.playerId).toBe(r.players[0].id);
    expect(await games(r, "Ann")).toBe(7000);
    expect(await games(r, "Gus")).toBe(-1000);
  });
});

describe("(c) a single-ball control: foursomes files one card per side, and its pot settles at the close", () => {
  it("every side's one card in, filed under its lead (a shape the app never stores): only the close is waited for, never the partner with no card", async () => {
    const r = await aRound("Foursomes");
    // Ann, Cat, Eve and Gus hold their side's one card; Bea, Dot, Fay and Hal
    // never will, because there is no second ball. Waiting for them would hold
    // the pot for ever: this is the exception the fix keeps.
    await prisma.teamScorecard.createMany({
      data: [0, 1, 2, 3].map((t) => ({
        eventId: r.eventId,
        stageId: r.stageId,
        teamId: r.teams[t],
        playerId: r.players[t * 2].id,
        strokes: JSON.stringify(t === 0 ? ANN_CARD : LEVEL),
      })),
    });
    expect(await pot(r), "a shared ball leaves the partner no card, so none is waited for: only the close is").toMatchObject({
      result: { provisional: true }, finalAtTheClose: true,
    });
    await closeRound(r);
    const view = await pot(r);
    expect(view?.result?.provisional).toBe(false);
    expect(view?.holes.find((h) => h.hole === 1)?.playerId).toBe(r.players[0].id);
    expect(await games(r, "Ann")).toBe(7000);
  });

  it("stored the usual way (one card for the side, no player on it): a closed round settles, nobody won a player's skin", async () => {
    const r = await aRound("Foursomes");
    await prisma.teamScorecard.createMany({
      data: [0, 1, 2, 3].map((t) => ({ eventId: r.eventId, stageId: r.stageId, teamId: r.teams[t], playerId: "", strokes: JSON.stringify(t === 0 ? ANN_CARD : LEVEL) })),
    });
    await prisma.stage.update({ where: { id: r.stageId }, data: { closedAt: new Date() } });
    const view = await pot(r);
    expect(view?.result?.provisional).toBe(false);
    expect(view!.result!.shares.every((s) => s.netCents === 0)).toBe(true);
    // Eight stakes were paid in and nobody won them: at the close the organizer hands each one back.
    expect(view!.transfers.map((t) => t.cents)).toEqual(new Array(8).fill(1000));
  });
});
