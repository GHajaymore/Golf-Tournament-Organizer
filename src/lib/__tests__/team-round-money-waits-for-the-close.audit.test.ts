import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A SIDE'S STROKE-PLAY ROUND PAYS AT THE CLOSE, NEVER BEFORE (Golf Product Lead, 24 Dec 2026; hard cases R1 to R13 and C1
 * to C12, Test Engineer, the same day; C14, both kinds of round in one tournament, from the review).
 *
 * THE RULING. A four-ball, best ball or shamble card in stroke play is returned when the round is closed or the tournament
 * completed. One partner certifies it (Rules 3.3b and 23.2b) and the app stores no signature for that, so before the close
 * any partner can still correct his own ball and the amount can still change: final only, never live. A group's own pot
 * waits for the same moment. Rounds with matches, one-ball sides, casual rounds and single players' cards are untouched.
 *
 * THE FAULT. Every side card was read as returned, so the money was final as soon as the last hole was typed: Ann was told
 * she is owed $30 and offered Mark settled, on a round still open; Dot corrected her 2nd, and Ann was owed $10.
 *
 * WORKED BY HAND, from the pot and not from the code. Ann and Bea v Cat and Dot; par 4s; no strokes given; $10 each, four
 * in, so the pot is $40.
 *   Ann alone wins   Birdies: her 3 on the 1st is the only one. Low gross: 71 against 72. Skins: the 1st is hers and the
 *                    rest are ties that carry and are never won. She takes $40 less her $10: +$30; the others -$10.
 *   Dot's 2nd, 4 to 3   A second birdie; a tie on 71; a second skin. $20 each: Ann and Dot +$10, Bea and Cat -$10.
 *   Waiting          every figure $0.00, nobody asked to pay anybody, the stake still shown, and the ruled words.
 * Every ball is holed out unless the row says so: a blank hole waits already, and a test with one would pass on nothing.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/team-round-money-waits-for-the-close.audit.test.ts
 */
const jar = vi.hoisted(() => new Map<string, string>());
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));
// The pot's card and the money card are drawn as the screens draw them; the pot's round picker asks the router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/prizes",
  useSearchParams: () => new URLSearchParams(""),
}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createSession, setActiveEvent } from "@/lib/auth";
import { recordSettlement } from "@/app/actions/expenses";
import { importTeamScores, saveTeamScorecard, saveTeamScorecards, setRoundClosed } from "@/app/actions/tournament";
import { moneyFor, roundMoneyFor, type RoundMoneyView } from "@/lib/services/expenses";
import { skinsPotFor, skinsSeasonFor, skinsSeasonSaid } from "@/lib/services/skins-pot";
import { RoundMoney } from "@/components/RoundMoney";
import { LEVEL, moneyClub, WHO, type MoneyEvent, type Who } from "./money-fixture";
import { CARDS_NOT_RETURNED, FINAL_AT_THE_CLOSE, HOLES_BLANK, WON_SHOWS_LATER, potCardText, withoutTags } from "./skins-pot-words";

const prisma = new PrismaClient();
const TAG = "zz-side-money-close";
const club = moneyClub(prisma, TAG);
const DESK = `${TAG}.desk@example.invalid`;
const dropUsers = () => prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
const user = async (email: string) =>
  (await prisma.user.create({ data: { email, name: `${TAG} somebody`, password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true } })).id;
let deskId = "";

beforeAll(async () => {
  await club.open();
  await dropUsers();
  deskId = await user(DESK);
}, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
    await dropUsers();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

type Figures = Record<Who, number>;
const NOTHING: Figures = { Ann: 0, Bea: 0, Cat: 0, Dot: 0 };
const ANN_ALONE: Figures = { Ann: 3000, Bea: -1000, Cat: -1000, Dot: -1000 };
const ANN_AND_DOT: Figures = { Ann: 1000, Bea: -1000, Cat: -1000, Dot: 1000 };

const ANN_CARD = LEVEL.map((s, i) => (i === 0 ? 3 : s));
/** Dot's card with her 2nd put right: the 4 she typed was a 3. */
const DOT_PUT_RIGHT = LEVEL.map((s, i) => (i === 1 ? 3 : s));
const cardOf = (w: Who) => [...(w === "Ann" ? ANN_CARD : LEVEL)];

const GAMES = ["birdies", "low-gross", "skins"] as const;
type Game = (typeof GAMES)[number] | "low-net";

async function skinsPot(e: MoneyEvent, stageId: string, groupKey = "") {
  await prisma.skinsPot.create({
    data: {
      eventId: e.eventId, stageId, net: false, scope: "full", groupKey, buyInCents: 1000,
      entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: true })) },
    },
  });
}
const play = (e: MoneyEvent, stageId: string, game: Game) => (game === "skins" ? skinsPot(e, stageId) : e.game(stageId, game));

/** A side's stroke round with the game on it; `who` have their full cards in, straight into the rows. */
async function aRound(e: MoneyEvent, game: Game, o: { stage?: Parameters<MoneyEvent["stage"]>[0]; who?: readonly Who[]; holes?: number } = {}) {
  const stageId = await e.stage({ format: "Four-Ball", ...o.stage });
  await play(e, stageId, game);
  const teams = await e.sides(stageId);
  const sideOf = (w: Who) => teams[w === "Ann" || w === "Bea" ? 0 : 1];
  for (const w of o.who ?? WHO) await e.ball(stageId, sideOf(w), e.id[w], cardOf(w).slice(0, o.holes ?? 18));
  return { stageId, sideOf };
}

const figures = async (e: MoneyEvent): Promise<Figures> => {
  const out = {} as Figures;
  for (const w of WHO) out[w] = (await moneyFor(e.eventId, e.email(w))).gamesCents;
  return out;
};
const closeRow = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
const moneyCard = (view: RoundMoneyView) =>
  withoutTags(renderToStaticMarkup(createElement(RoundMoney, { view }))).replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ");
const pot = (e: MoneyEvent, stageId: string, groupKey = "") => skinsPotFor(e.eventId, stageId, false, "full", groupKey);
const AT_THE_CLOSE = "Round 1 (every hole in, final when the round is closed)";

/** WAITING, in every place it is asked: the ledger, the settle-up, the round's row, the words Ann reads, and the pot's card. */
async function isWaiting(e: MoneyEvent, stageId: string, game: Game) {
  expect(await figures(e), "somebody was shown an amount before the round was closed").toEqual(NOTHING);
  for (const w of WHO) expect((await moneyFor(e.eventId, e.email(w))).transfers, `${w} was asked to settle up`).toEqual([]);
  const view = await roundMoneyFor(e.eventId, e.email("Ann"));
  expect(view.rounds.find((r) => r.stageId === stageId)).toMatchObject({ final: false, waitsForTheClose: true, yourCents: 0, settledSoFarCents: 0, standing: [] });
  expect(view.stake, "her stake is still shown").toMatchObject({ games: 1, cents: 1000 });
  const said = moneyCard(view);
  expect(said, "the round's line did not say what it waits on").toContain(AT_THE_CLOSE);
  expect(said).toMatch(/10\.00 in/);
  expect(said, "nobody can return a side's card").not.toContain("cards not returned yet");
  expect(said, "an amount was shown").not.toMatch(/[+−]\D?\d/);
  if (game !== "skins") return;
  const sheet = await pot(e, stageId);
  expect(sheet, "the pot").toMatchObject({ result: { provisional: true, shares: [] }, transfers: [], finalAtTheClose: true, cardsNotReturned: false });
  const card = potCardText(stageId, sheet);
  expect(card).toContain(`${FINAL_AT_THE_CLOSE} ${WON_SHOWS_LATER}`);
  expect(card).not.toContain(CARDS_NOT_RETURNED);
  expect(card).not.toContain(HOLES_BLANK);
}

/** An event the actions will take a card on, with the desk and Dot able to sign in. */
async function anOpenEvent() {
  const e = await club.event({ launchedAt: new Date(), scoreApproval: "players" });
  await prisma.account.create({ data: { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" } });
  await prisma.account.create({ data: { eventId: e.eventId, email: e.email("Dot"), name: `${TAG} Dot`, role: "player" } });
  const dotId = await user(e.email("Dot"));
  const as = async (who: "desk" | "Dot") => {
    jar.clear();
    await createSession(who === "desk" ? deskId : dotId);
    await setActiveEvent(e.eventId);
  };
  return { e, as };
}

describe("every hole in and the round open: waiting, whatever the game and whatever the format", () => {
  it.each(GAMES)("R1, R13 four-ball, %s: nobody is shown an amount, and Ann's Money says what the round waits for", async (game) => {
    const e = await club.event();
    const { stageId } = await aRound(e, game);
    await isWaiting(e, stageId, game);
  });

  it.each([
    { label: "best ball", stage: { format: "Best Ball" }, holes: 18 },
    { label: "shamble", stage: { format: "Shamble" }, holes: 18 },
    { label: "nine holes", stage: { holes: 9, nine: "front" }, holes: 9 },
  ])("R2 $label: the same for the birdies and the skins, and the close pays them", async ({ stage, holes }) => {
    for (const game of ["birdies", "skins"] as const) {
      const e = await club.event();
      const { stageId } = await aRound(e, game, { stage, holes });
      await isWaiting(e, stageId, game);
      await closeRow(stageId);
      expect(await figures(e), `${game}: these cards pay once the round is closed`).toEqual(ANN_ALONE);
    }
  });

  it("R2 low net, everybody off scratch: the same", async () => {
    const e = await club.event();
    const { stageId } = await aRound(e, "low-net", { stage: { scoringBasis: "net" } });
    await isWaiting(e, stageId, "low-net");
    await closeRow(stageId);
    expect(await figures(e)).toEqual(ANN_ALONE);
  });

  it("and it says so only once every card is in: with Dot still to come it is still being played", async () => {
    const e = await club.event();
    const { stageId } = await aRound(e, "birdies", { who: ["Ann", "Bea", "Cat"] });
    const view = await roundMoneyFor(e.eventId, e.email("Ann"));
    expect(view.rounds.find((r) => r.stageId === stageId)).toMatchObject({ final: false, waitsForTheClose: false });
    expect(moneyCard(view)).not.toContain("final when the round is closed");
  });
});

describe("whichever door typed the last hole", () => {
  it("R3 the desk, card by card and several at once", async () => {
    const { e, as } = await anOpenEvent();
    const { stageId, sideOf } = await aRound(e, "birdies", { who: [] });
    await as("desk");
    const first = (["Ann", "Bea", "Cat"] as const).map((w) => ({ teamId: sideOf(w), playerId: e.id[w], matchId: "", strokes: cardOf(w) }));
    expect((await saveTeamScorecards(first)).map((r) => r.ok), "the desk could not save three cards").toEqual([true, true, true]);
    expect(await saveTeamScorecard(sideOf("Dot"), e.id.Dot, "", cardOf("Dot"))).toMatchObject({ ok: true });
    await isWaiting(e, stageId, "birdies");
  });

  it("R4, R6 Dot types the last card herself, puts her 2nd right, and the close pays the corrected cards: never +$30", async () => {
    const { e, as } = await anOpenEvent();
    const { stageId, sideOf } = await aRound(e, "skins", { who: ["Ann", "Bea", "Cat"] });
    await as("Dot");
    expect(await saveTeamScorecard(sideOf("Dot"), e.id.Dot, "", cardOf("Dot"))).toMatchObject({ ok: true });
    await isWaiting(e, stageId, "skins");
    expect(await saveTeamScorecard(sideOf("Dot"), e.id.Dot, "", [...DOT_PUT_RIGHT]), "a player corrects her own ball until the close").toMatchObject({ ok: true });
    await isWaiting(e, stageId, "skins");
    await as("desk");
    expect(await setRoundClosed(stageId, true, true)).toMatchObject({ ok: true });
    expect(await figures(e)).toEqual(ANN_AND_DOT);
    expect((await moneyFor(e.eventId, e.email("Bea"))).transfers.length, "and now somebody is asked to settle up").toBeGreaterThan(0);
  });

  it("R5 all four cards from a file", async () => {
    const { e, as } = await anOpenEvent();
    const { stageId } = await aRound(e, "low-gross", { who: [] });
    await as("desk");
    expect(await importTeamScores(stageId, WHO.map((w) => ({ playerId: e.id[w], strokes: cardOf(w) })))).toMatchObject({ ok: true, written: 4 });
    await isWaiting(e, stageId, "low-gross");
  });

  it("R12 a round the committee enters from paper cards: a side's card typed at the desk is not returned there", async () => {
    const { e, as } = await anOpenEvent();
    const { stageId, sideOf } = await aRound(e, "birdies", { who: [], stage: { scoreKeeping: "organizer" } });
    await as("desk");
    for (const w of WHO) expect(await saveTeamScorecard(sideOf(w), e.id[w], "", cardOf(w))).toMatchObject({ ok: true });
    await isWaiting(e, stageId, "birdies");
  });
});

describe("a group's own pot, the other rounds, and the round opened again", () => {
  it.each(["skins", "birdies"] as const)("R8 the first four are in and their own %s pot waits for the close, with the second four still out", async (game) => {
    const e = await club.event();
    const others: string[] = [];
    for (const w of ["Eve", "Fay", "Gus", "Hal"]) others.push(await e.player(w));
    const groups = [{ name: "Group 1", time: "08:00", startHole: 1, playerIds: WHO.map((w) => e.id[w]) }, { name: "Group 2", time: "08:10", startHole: 1, playerIds: others }];
    const stageId = await e.stage({ format: "Four-Ball", teeSheet: JSON.stringify({ groups }) });
    const teams = await e.sides(stageId, [[e.id.Ann, e.id.Bea], [e.id.Cat, e.id.Dot], others.slice(0, 2), others.slice(2)]);
    if (game === "skins") await skinsPot(e, stageId, "Group 1");
    else {
      await e.game(stageId, "birdies", {
        groupKey: "Group 1", entryMode: "opt-in",
        entrants: { create: WHO.map((w) => ({ playerId: e.id[w], confirmed: true })) },
      });
    }
    for (const w of WHO) await e.ball(stageId, teams[w === "Ann" || w === "Bea" ? 0 : 1], e.id[w], cardOf(w));

    expect(await figures(e), "the four were told who won before the round was closed").toEqual(NOTHING);
    expect((await moneyFor(e.eventId, e.email("Bea"))).transfers).toEqual([]);
    if (game === "skins") {
      const sheet = await pot(e, stageId, "Group 1");
      // Who is in, the stake, and who leads by name; no amount. Their own holes are all in, so it waits for the close.
      expect(sheet).toMatchObject({ buyInCents: 1000, finalAtTheClose: true, transfers: [], result: { provisional: true, shares: [], potCents: 4000 } });
      expect(sheet?.result?.skinsByPlayer.find((s) => s.playerId === e.id.Ann)?.skins).toBe(1);
      expect(potCardText(stageId, sheet)).toContain(FINAL_AT_THE_CLOSE);
    }
    await closeRow(stageId);
    expect(await figures(e)).toEqual(ANN_ALONE);
  });

  it("R9 closed and paid in part, then opened again: the games go back to $0.00, Bea's recorded $10 stays, and the line that would turn it round waits", async () => {
    const { e, as } = await anOpenEvent();
    const { stageId } = await aRound(e, "birdies");
    await as("desk");
    expect(await setRoundClosed(stageId, true, true)).toMatchObject({ ok: true });
    expect(await figures(e)).toEqual(ANN_ALONE);
    expect(await recordSettlement(e.id.Bea, e.id.Ann, 1000)).toMatchObject({ ok: true });
    expect(await setRoundClosed(stageId, false)).toMatchObject({ ok: true });
    expect(await figures(e)).toEqual(NOTHING);
    expect(moneyCard(await roundMoneyFor(e.eventId, e.email("Ann")))).toContain(AT_THE_CLOSE);
    const kept = await prisma.settlement.findMany({ where: { eventId: e.eventId }, select: { fromPlayerId: true, toPlayerId: true, cents: true } });
    expect(kept, "a payment that was made is a fact").toEqual([{ fromPlayerId: e.id.Bea, toPlayerId: e.id.Ann, cents: 1000 }]);
    /**
     * WHAT THE SETTLE-UP LISTS THEN (ruled 24 Dec 2026, built 28 Dec as M12): the games are nothing and the payment stands,
     * so the one line left is Bea's own $10 turned round, Ann to Bea. Not a figure is worked differently: Ann still stands
     * at -$10.00 and the line is still in the list. But all of it WAITS (`waitingPart`), so it has no Mark settled and the
     * door refuses it, under the sentence that a game is not final yet. The words are `a-waiting-line-says-so.test.tsx`.
     */
    const ann = await moneyFor(e.eventId, e.email("Ann"));
    expect(ann.gamesWait, "the list says a game with money in it is not final").toBe(true);
    expect(ann, "the figure is the one it was").toMatchObject({ netCents: -1000, gamesCents: 0 });
    expect(ann.transfers).toMatchObject([{ fromPlayerId: e.id.Ann, toPlayerId: e.id.Bea, cents: 1000, waitsCents: 1000 }]);
    expect(await recordSettlement(e.id.Ann, e.id.Bea, 1000), "handing it back is not recorded while the game waits").toMatchObject({ ok: false });
    expect(await prisma.settlement.count({ where: { eventId: e.eventId } })).toBe(1);
  });

  it("R10 Round 1 closed and Round 2 a full four-ball still open: Round 1's money only, and Round 2 named for the close", async () => {
    const e = await club.event();
    const first = await e.stage({ closedAt: new Date() });
    await e.game(first, "birdies");
    for (const w of WHO) await e.card(first, e.id[w], cardOf(w), { status: "certified", certifiedBy: "zz marker", certifiedAt: new Date() });
    await aRound(e, "birdies");
    expect(await figures(e)).toEqual(ANN_ALONE);
    const view = await roundMoneyFor(e.eventId, e.email("Ann"));
    expect(view.yourTotalCents).toBe(3000);
    expect(moneyCard(view)).toContain("Still being played: Round 2 (every hole in, final when the round is closed).");
  });

  it("R11 the season's skins leave this week out until its round is closed", async () => {
    const e = await club.event({ shape: "series" });
    await aRound(e, "skins", { stage: { closedAt: new Date() } });
    const { stageId } = await aRound(e, "skins");
    const ann = async () => (await skinsSeasonFor(e.eventId)).find((r) => r.playerId === e.id.Ann);
    expect(await ann()).toMatchObject({ netCents: 3000, weeksPlayed: 1 });
    // And says which, and why (M13): every hole of Round 2 is in, and only its close is left.
    expect((await skinsSeasonSaid(e.eventId)).notCounted).toBe("Not counted yet: Round 2. It is not closed.");
    await closeRow(stageId);
    expect(await ann()).toMatchObject({ netCents: 6000, weeksPlayed: 2 });
    expect((await skinsSeasonSaid(e.eventId)).notCounted, "every round closed: no line").toBe("");
  });

  it("somebody withdrawing does not release it: the cards left can still be corrected", async () => {
    const e = await club.event();
    const { stageId } = await aRound(e, "birdies");
    await prisma.player.update({ where: { id: e.id.Dot }, data: { status: "withdrawn" } });
    expect(await figures(e)).toEqual(NOTHING);
    expect((await roundMoneyFor(e.eventId, e.email("Ann"))).rounds.find((r) => r.stageId === stageId)).toMatchObject({ final: false, waitsForTheClose: true });
  });
});

describe("the controls: what paid before still pays, and what paid nobody still does", () => {
  it.each(GAMES)("C1 the round closed, %s: Ann +$30.00, the others -$10.00", async (game) => {
    const e = await club.event();
    const { stageId } = await aRound(e, game, { stage: { closedAt: new Date() } });
    expect(await figures(e)).toEqual(ANN_ALONE);
    const view = await roundMoneyFor(e.eventId, e.email("Ann"));
    expect(view.rounds.find((r) => r.stageId === stageId)).toMatchObject({ final: true, waitsForTheClose: false, yourCents: 3000 });
  });

  it.each(GAMES)("C2 the round never closed and the tournament completed, %s: the same", async (game) => {
    const e = await club.event({ status: "completed", completedAt: new Date() });
    await aRound(e, game);
    expect(await figures(e)).toEqual(ANN_ALONE);
  });

  it.each(GAMES)("C3 a casual four-ball, open, %s: the same, because nobody signs a card there", async (game) => {
    const e = await club.event({ shape: "match" });
    const { stageId } = await aRound(e, game);
    expect(await figures(e)).toEqual(ANN_ALONE);
    expect((await roundMoneyFor(e.eventId, e.email("Ann"))).rounds.find((r) => r.stageId === stageId)).toMatchObject({ final: true, waitsForTheClose: false });
  });

  describe.each([
    { label: "C4 the cards filed under their match", named: true },
    { label: "C5 the cards naming only their side and round", named: false },
  ])("a four-ball MATCH that is over, the round open: $label", ({ named }) => {
    it.each(["birdies", "skins"] as const)("the %s pay today", async (game) => {
      const e = await club.event();
      const stageId = await e.stage({ type: "Round Robin", format: "Four-Ball" });
      await play(e, stageId, game);
      const teams = await e.sides(stageId);
      // Ann's 3 wins the 1st and every other hole is halved.
      const matchId = await e.sideMatch(stageId, teams[0], teams[1], "A" + "H".repeat(17));
      for (const w of WHO) await e.ball(stageId, teams[w === "Ann" || w === "Bea" ? 0 : 1], e.id[w], cardOf(w), named ? { matchId } : {});
      expect(await figures(e)).toEqual(ANN_ALONE);
      expect((await roundMoneyFor(e.eventId, e.email("Ann"))).rounds.find((r) => r.stageId === stageId)).toMatchObject({ final: true, waitsForTheClose: false });
    });
  });

  it("C6 the match bet and the Nassau on a four-ball match: paid as each is decided, the round open", async () => {
    // $10 a man for the match. $10 a man for each of the front, the back and the eighteen: the front and the eighteen are
    // Ann and Bea's by the 1st, the back is all halved. With nine holes played only the front is decided.
    const over = "A" + "H".repeat(17);
    for (const [kind, holes, each] of [["match", over, 1000], ["nassau", over, 2000], ["nassau", "A" + "H".repeat(8) + ".".repeat(9), 1000]] as const) {
      const e = await club.event();
      const stageId = await e.stage({ type: "Round Robin", format: "Four-Ball" });
      await e.game(stageId, kind);
      const teams = await e.sides(stageId);
      await e.sideMatch(stageId, teams[0], teams[1], holes);
      expect(await figures(e), `${kind}, ${holes}`).toEqual({ Ann: each, Bea: each, Cat: -each, Dot: -each });
    }
  });

  it.each(["birdies", "skins"] as const)("C7 singles played on cards: the %s pay when the matches are over, the round open", async (game) => {
    const e = await club.event();
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", "A" + "H".repeat(17)], ["Cat", "Dot", "H".repeat(18)]]);
    await play(e, stageId, game);
    for (const [matchId, slot, w] of [[matchIds[0], "A", "Ann"], [matchIds[0], "B", "Bea"], [matchIds[1], "A", "Cat"], [matchIds[1], "B", "Dot"]] as const) {
      await prisma.matchScorecard.create({ data: { eventId: e.eventId, matchId, slot, strokes: JSON.stringify(cardOf(w)) } });
    }
    expect(await figures(e)).toEqual(ANN_ALONE);
  });

  it.each(["birdies", "skins"] as const)("C14 Round 1 four-ball matches and Round 2 a four-ball medal in ONE tournament, both open, %s: Round 1 pays and Round 2 waits", async (game) => {
    // Whether a side's card is a match's is asked of its own ROUND: a fixture elsewhere in the tournament says nothing of it.
    const e = await club.event();
    const matchRound = await e.stage({ type: "Round Robin", format: "Four-Ball" });
    await play(e, matchRound, game);
    const teams = await e.sides(matchRound);
    const matchId = await e.sideMatch(matchRound, teams[0], teams[1], "A" + "H".repeat(17));
    for (const w of WHO) await e.ball(matchRound, teams[w === "Ann" || w === "Bea" ? 0 : 1], e.id[w], cardOf(w), { matchId });
    const { stageId: medal } = await aRound(e, game);

    expect(await figures(e), "Round 1's money only: the medal's cards can still be corrected").toEqual(ANN_ALONE);
    const view = await roundMoneyFor(e.eventId, e.email("Ann"));
    expect(view.rounds.find((r) => r.stageId === matchRound)).toMatchObject({ final: true, waitsForTheClose: false, yourCents: 3000 });
    expect(view.rounds.find((r) => r.stageId === medal)).toMatchObject({ final: false, waitsForTheClose: true, yourCents: 0, standing: [] });
    expect(moneyCard(view)).toContain("Still being played: Round 2 (every hole in, final when the round is closed).");

    await closeRow(medal);
    expect(await figures(e), "the same $30.00 again, once the medal is closed").toEqual({ Ann: 6000, Bea: -2000, Cat: -2000, Dot: -2000 });
  });

  it("C8 Bea picked up on the 5th: it waits for that hole, in the words it has always had", async () => {
    const e = await club.event();
    const { stageId, sideOf } = await aRound(e, "skins", { who: ["Ann", "Cat", "Dot"] });
    const fifth = LEVEL.map((_, i) => i === 4);
    await e.ball(stageId, sideOf("Bea"), e.id.Bea, LEVEL.map((s, i) => (i === 4 ? null : s)), { pickedUp: JSON.stringify(fifth) });
    expect(await figures(e)).toEqual(NOTHING);
    const sheet = await pot(e, stageId);
    expect(sheet).toMatchObject({ result: { provisional: true }, finalAtTheClose: false, cardsNotReturned: false });
    expect(potCardText(stageId, sheet)).toContain(HOLES_BLANK);
    const view = await roundMoneyFor(e.eventId, e.email("Ann"));
    expect(view.rounds.find((r) => r.stageId === stageId)).toMatchObject({ final: false, waitsForTheClose: false, holesReturned: 17 });
    expect(moneyCard(view)).not.toContain("final when the round is closed");
  });

  it("C9 foursomes, one card a side: nobody's own birdie, so nobody is paid, open or closed", async () => {
    const e = await club.event();
    const stageId = await e.stage({ format: "Foursomes" });
    await e.game(stageId, "birdies");
    const teams = await e.sides(stageId);
    await e.ball(stageId, teams[0], "", ANN_CARD);
    await e.ball(stageId, teams[1], "", LEVEL);
    expect(await figures(e)).toEqual(NOTHING);
    await closeRow(stageId);
    expect(await figures(e)).toEqual(NOTHING);
  });

  it("C10, C11 the round closed: Dot is refused her own card, and the desk's correction moves the money", async () => {
    const { e, as } = await anOpenEvent();
    const { stageId, sideOf } = await aRound(e, "birdies");
    await as("desk");
    expect(await setRoundClosed(stageId, true, true)).toMatchObject({ ok: true });
    await as("Dot");
    expect(await saveTeamScorecard(sideOf("Dot"), e.id.Dot, "", [...DOT_PUT_RIGHT])).toMatchObject({ ok: false });
    expect(await figures(e)).toEqual(ANN_ALONE);
    await as("desk");
    expect(await saveTeamScorecard(sideOf("Dot"), e.id.Dot, "", [...DOT_PUT_RIGHT])).toMatchObject({ ok: true });
    expect(await figures(e)).toEqual(ANN_AND_DOT);
  });

  it("C12 single players' cards only written down keep their own words: they CAN be returned before the close", async () => {
    const e = await club.event();
    const first = await e.stage({ closedAt: new Date() });
    await e.game(first, "birdies");
    for (const w of WHO) await e.card(first, e.id[w], cardOf(w));
    const second = await e.stage();
    await skinsPot(e, second);
    for (const w of WHO) await e.card(second, e.id[w], cardOf(w));
    const view = await roundMoneyFor(e.eventId, e.email("Ann"));
    expect(view.rounds.find((r) => r.stageId === second)).toMatchObject({ final: false, cardsToReturn: 4, waitsForTheClose: false });
    expect(moneyCard(view)).toContain("Round 2 (every hole in, cards not returned yet)");
    expect(moneyCard(view)).not.toContain("final when the round is closed");
    const card = potCardText(second, await pot(e, second));
    expect(card).toContain(CARDS_NOT_RETURNED);
    expect(card).not.toContain(FINAL_AT_THE_CLOSE);
  });
});
