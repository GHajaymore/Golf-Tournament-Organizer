import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PrismaClient } from "@prisma/client";
import { recordSettlement } from "@/app/actions/expenses";
import { savePlayMatchCard, savePlayMatchHoles } from "@/app/actions/play";
import { forfeitMatch, setRoundClosed } from "@/app/actions/tournament";
import { MoneyClient } from "@/components/MoneyClient";
import { matchKeptBy } from "@/lib/domain/match-kept-by";
import { casualMoney } from "@/lib/services/casual-round";
import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { moneyShownTo, roundMoneyShownTo, type MoneyViewer } from "@/lib/services/money-shown";
import type { PotRound } from "./a-pot-waits-rows";
import { wordsOnThePage } from "./drawn-words";
import { WHO, type MoneyEvent, type moneyClub, type Who } from "./money-fixture";

/**
 * THE ROUNDS OF "WHOEVER SET A CASUAL ROUND UP CAN FINISH IT" (design of 2 Jan 2027), and the doors the rows press. Shared by
 * the real-row files about the finish press. No test that existed before reads this file; `money-fixture.ts` and
 * `a-pot-waits-rows.ts` are as they were.
 *
 * A CARD is written as eighteen characters, one a hole: the strokes taken ("3", "4"), or "." where the player has no score.
 * A MATCH is written as `money-fixture.ts` writes one: "A" a hole to Ann, "B" to Bea, "H" halved, "." no result.
 * Par 4 on every hole, everybody scratch, gross, so a 3 beats a 4 and nothing else is in play.
 *
 * The doors are the app's own: `setRoundClosed` for the tick and the untick, `recordSettlement` for a payment,
 * `savePlayMatchCard` and `savePlayMatchHoles` for a phone on the round code. Who is signed in is the test file's to say
 * (`signIn`), because each file puts its own session under `@/lib/auth`.
 */
/**
 * Said after the people who are short, where one skins game of the round has no score at all and another has (the build's
 * words of 2 Jan 2027). THESE WORDS WAIT FOR THE GOLF PRODUCT LEAD: they are held here and nowhere else in the rows.
 */
export const NOBODY_IN_ONE_GAME = "A skins game in this round has no score on its holes, so its stakes go back.";

export const cells = (card: string): (number | null)[] => [...card].map((hole) => (hole === "." ? null : Number(hole)));

/** One casual round, its host, and what can be pressed on it. */
export interface FinishRound extends PotRound {
  /** The one match of a casual match; "" for a round of stroke cards. */
  matchId: string;
  /** Who is in the round's skins pot, in the fixture's order. */
  inIt: Who[];
}

/** The round's own money card, as `CasualRoundScreen` is handed it. */
export interface MoneyCard {
  final: boolean;
  /** "Bea pays Ann $3.00", the fixture's mark taken off the names. */
  handovers: string[];
  /** What a game of it still waits for, in words; "" when nothing does. */
  waits: string;
  /** The card would print "Everyone's square.": final, nobody pays anybody, and nothing waits. */
  square: boolean;
}

/** What the settle-up asks: each line with the part of it that waits, and where each player stands. Cents. */
export interface SettleUp {
  gamesWait: boolean;
  /** "Ann>Bea 300 waits 300", sorted. */
  lines: string[];
  /** By name: [what stands, what of it waits]. */
  stands: Record<string, [number, number]>;
}

export interface Sessions {
  /** The host of the round, at their own phone; null for nobody. */
  signIn: (session: Record<string, unknown> | null) => void;
  /** A phone in by the round code; null for none. */
  onCode: (play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null) => void;
}

export function finishPressRows(prisma: PrismaClient, club: ReturnType<typeof moneyClub>, tag: string, sessions: Sessions) {
  const bare = (words: string) => words.split(`${tag} `).join("");

  /** $9 each, the round's own pot (`groupKey` ""), every stake confirmed. */
  const skins = (e: MoneyEvent, stageId: string, inIt: readonly Who[]) =>
    prisma.skinsPot.create({
      data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey: "", buyInCents: 900, entrants: { create: inIt.map((w) => ({ playerId: e.id[w], confirmed: true })) } },
    });
  const closes = (stageId: string) => async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  };
  /** Whoever set the round up: the admin seat `createMatch` gives its maker, and Ann plays in it under the same address. */
  const hostSeat = (e: MoneyEvent) => prisma.account.create({ data: { eventId: e.eventId, email: e.email("Ann"), name: `${tag} Ann`, role: "admin" } });
  const onlyThese = (e: MoneyEvent, inIt: readonly Who[]) => prisma.player.deleteMany({ where: { id: { in: WHO.filter((w) => !inIt.includes(w)).map((w) => e.id[w]) } } });

  const setCards = async (e: MoneyEvent, matchId: string, cards: { Ann: string; Bea: string }) => {
    for (const [slot, who] of [["A", "Ann"], ["B", "Bea"]] as const) {
      const strokes = JSON.stringify(cells(cards[who]));
      await prisma.matchScorecard.upsert({ where: { matchId_slot: { matchId, slot } }, create: { eventId: e.eventId, matchId, slot, strokes }, update: { strokes } });
    }
  };

  /**
   * A CASUAL MATCH of two with $9 skins, and $10 on the match where asked. `cards`: kept on gross stroke cards, each side's
   * as given. No `cards`: kept by who won each hole, with no stroke anywhere. `skins: false`: the stake on the match is the only money.
   */
  async function casualMatch(o: { holes: string; cards?: { Ann: string; Bea: string }; matchBet?: boolean; nine?: "back"; skins?: false }): Promise<FinishRound> {
    const e = await club.event({ shape: "match", scoreEntryBy: "players", scoreEntryWindow: "during" });
    const inIt: Who[] = ["Ann", "Bea"];
    await onlyThese(e, inIt);
    await hostSeat(e);
    // A nine-hole round says which nine of the course it is; its card and its match hold nine holes.
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", o.holes]], { ...(o.cards ? { scoreInput: "gross-cards" } : {}), ...(o.nine ? { holes: 9, nine: o.nine } : {}) });
    const { cards } = o;
    if (cards) await setCards(e, matchIds[0], cards);
    if (o.skins !== false) await skins(e, stageId, inIt);
    if (o.matchBet) await e.game(stageId, "match");
    return { e, stageId, casual: true, matchId: matchIds[0], inIt, holesAre: async () => undefined, close: closes(stageId) };
  }

  /** TWO CASUAL MATCHES IN ONE ROUND, Ann v Bea and Cat v Dot, kept by who won each hole: $10 on the first match only, and no skins. */
  async function twoMatches(holes: readonly [string, string]): Promise<FinishRound> {
    const e = await club.event({ shape: "match", scoreEntryBy: "players", scoreEntryWindow: "during" });
    await hostSeat(e);
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", holes[0]], ["Cat", "Dot", holes[1]]]);
    await e.game(stageId, "match", { groupKey: "Ann and Bea", agreedWith: [e.id.Ann, e.id.Bea] });
    return { e, stageId, casual: true, matchId: matchIds[0], inIt: [...WHO], holesAre: async () => undefined, close: closes(stageId) };
  }

  /**
   * A CASUAL FOUR-BALL, Ann and Bea against Cat and Dot, kept on gross stroke cards: each player's own ball filed under the
   * match, $10 a player on the match, and no skins. `sides`: the two sides' ids, Ann and Bea's first.
   */
  async function casualPairs(o: { holes: string; cards: Record<Who, string> }): Promise<FinishRound & { sides: string[] }> {
    const e = await club.event({ shape: "match", scoreEntryBy: "players", scoreEntryWindow: "during" });
    await hostSeat(e);
    const stageId = await e.stage({ type: "Round Robin", format: "Four-Ball", matchKeptBy: "cards" });
    const sides = await e.sides(stageId);
    const matchId = await e.sideMatch(stageId, sides[0], sides[1], o.holes);
    for (const w of WHO) await e.ball(stageId, sides[w === "Ann" || w === "Bea" ? 0 : 1], e.id[w], cells(o.cards[w]), { matchId });
    await e.game(stageId, "match");
    return { e, stageId, casual: true, matchId, inIt: [...WHO], sides, holesAre: async () => undefined, close: closes(stageId) };
  }

  /** A CASUAL ROUND OF STROKE CARDS with $9 skins: whoever has a card is in the round and in the pot. */
  async function casualStroke(cards: Partial<Record<Who, string>>): Promise<FinishRound> {
    const e = await club.event({ shape: "match" });
    const inIt = WHO.filter((w) => cards[w] !== undefined);
    await onlyThese(e, inIt);
    await hostSeat(e);
    const stageId = await e.stage();
    for (const w of inIt) await e.card(stageId, e.id[w], cells(cards[w] ?? ""), { status: "entered" });
    await skins(e, stageId, inIt);
    return { e, stageId, casual: true, matchId: "", inIt, holesAre: async () => undefined, close: closes(stageId) };
  }

  /** A second skins game of the same round, between friends, under a name of its own: $9 each, every stake confirmed. */
  const secondGame = (r: FinishRound, between: readonly Who[], name: string) =>
    prisma.skinsPot.create({
      data: { eventId: r.e.eventId, stageId: r.stageId, net: false, scope: "full", groupKey: name, buyInCents: 900, entrants: { create: between.map((w) => ({ playerId: r.e.id[w], confirmed: true })) } },
    });

  const asHost = (r: PotRound) => sessions.signIn({ eventId: r.e.eventId, email: r.e.email("Ann"), name: `${tag} Ann`, role: "admin", viewRole: "admin" });
  const asPlayer = (r: PotRound, w: Who) => sessions.signIn({ eventId: r.e.eventId, email: r.e.email(w), name: `${tag} ${w}`, role: "player", viewRole: "player" });

  /** THE TICK, pressed by the host. `confirm` is sent as given: the door takes whatever it is sent. */
  async function finish(r: PotRound, confirm?: unknown) {
    asHost(r);
    return confirm === undefined ? setRoundClosed(r.stageId, true) : setRoundClosed(r.stageId, true, confirm as boolean);
  }
  /** THE UNTICK, pressed by the host. */
  async function untick(r: PotRound) {
    asHost(r);
    return setRoundClosed(r.stageId, false);
  }
  /** THE CONCESSION, recorded by the host at the desk (Score entry, "Somebody conceded?"): `by` is a player's id, or a side's. */
  async function concede(r: FinishRound, by: string) {
    asHost(r);
    return forfeitMatch(r.matchId, by);
  }
  /** A payment recorded by the one who paid it, on their own phone. */
  async function paid(r: PotRound, from: Who, to: Who, cents: number) {
    asPlayer(r, from);
    return recordSettlement(r.e.id[from], r.e.id[to], cents);
  }
  /** A friend's phone on the round code sends the whole of their own stroke card. */
  async function codeCard(r: FinishRound, w: Who, card: string) {
    sessions.signIn(null);
    sessions.onCode({ eventId: r.e.eventId, stageId: r.stageId, playerId: r.e.id[w], playerName: `${tag} ${w}`, roundLabel: "Round 1" });
    try {
      return await savePlayMatchCard(r.matchId, cells(card));
    } finally {
      sessions.onCode(null);
    }
  }
  /** A friend's phone on the round code taps who won each hole. */
  async function codeHoles(r: FinishRound, w: Who, holes: string) {
    sessions.signIn(null);
    sessions.onCode({ eventId: r.e.eventId, stageId: r.stageId, playerId: r.e.id[w], playerName: `${tag} ${w}`, roundLabel: "Round 1" });
    try {
      return await savePlayMatchHoles(r.matchId, [...holes].map((hole) => (hole === "." ? null : (hole as "A" | "B" | "H"))));
    } finally {
      sessions.onCode(null);
    }
  }

  const closedAt = async (r: PotRound) => (await prisma.stage.findUniqueOrThrow({ where: { id: r.stageId }, select: { closedAt: true } })).closedAt;
  /** Every line of the record of this round's event, oldest first: what was done, and what was said of it. */
  const record = async (r: PotRound) => (await prisma.auditLog.findMany({ where: { eventId: r.e.eventId }, orderBy: { createdAt: "asc" } })).map((line) => JSON.stringify(line));
  /** Every payment row, whole: id, who, cents, when. */
  const payments = async (r: PotRound) => (await prisma.settlement.findMany({ where: { eventId: r.e.eventId }, orderBy: { settledAt: "asc" } })).map((row) => JSON.stringify(row));
  /** The cards as the table holds them. */
  const storedCards = async (r: FinishRound) =>
    Object.fromEntries((await prisma.matchScorecard.findMany({ where: { matchId: r.matchId }, select: { slot: true, strokes: true } })).map((row) => [row.slot, row.strokes]));
  const storedHoles = async (r: FinishRound) => (await prisma.match.findUniqueOrThrow({ where: { id: r.matchId }, select: { holes: true } })).holes;
  /** Who the match's row says gave it up: a player's id, a side's, or "". */
  const concededBy = async (r: FinishRound) => (await prisma.match.findUniqueOrThrow({ where: { id: r.matchId }, select: { forfeitedBy: true } })).forfeitedBy;
  /** How the round's matches are kept, by the app's own reader: "cards" or "holes". */
  const keptBy = async (r: PotRound) => matchKeptBy(await prisma.stage.findUniqueOrThrow({ where: { id: r.stageId }, select: { type: true, format: true, scoreInput: true, matchKeptBy: true } }));

  /** The round's own money card, read as the screen reads it, for whoever is looking. */
  async function moneyCard(r: PotRound, w: Who = "Ann"): Promise<MoneyCard> {
    const cash = await casualMoney(r.e.eventId, r.e.email(w));
    return {
      final: cash.final,
      handovers: cash.handovers.map(bare),
      waits: cash.gamesNotWorkedOut,
      square: cash.final && cash.handovers.length === 0 && !cash.gamesNotWorkedOut,
    };
  }

  /** The settle-up as Money and the organizer's ledger are handed it. */
  async function settleUp(r: PotRound): Promise<SettleUp> {
    const view = await moneyFor(r.e.eventId, r.e.email("Ann"), { isStaff: true });
    return {
      gamesWait: view.gamesWait,
      lines: view.transfers.map((t) => `${bare(t.fromName)}>${bare(t.toName)} ${t.cents} waits ${t.waitsCents ?? 0}`).sort(),
      stands: Object.fromEntries(view.standing.filter((s) => s.netCents !== 0 || (s.waitsCents ?? 0) !== 0).map((s) => [bare(s.name), [s.netCents, s.waitsCents ?? 0]])),
    };
  }

  /** Where everybody stands on the round, in cents, nobody at nothing; and whether the round's row says its pot waits. */
  async function stands(r: PotRound): Promise<{ final: boolean; potWaits: boolean; standing: Record<string, number> }> {
    const view = await roundMoneyFor(r.e.eventId, r.e.email("Ann"));
    const row = view.rounds.find((round) => round.stageId === r.stageId);
    return {
      final: row?.final ?? false,
      potWaits: (row as { potWaits?: boolean } | undefined)?.potWaits === true,
      standing: Object.fromEntries((row?.standing ?? []).filter((s) => s.netCents !== 0).map((s) => [bare(s.name), s.netCents])),
    };
  }

  /** A player's own Money, drawn to its words as `/me/money` draws it. */
  async function moneyOf(r: PotRound, w: Who): Promise<string> {
    const viewer: MoneyViewer = { email: r.e.email(w), name: `${tag} ${w}`, role: "player", viewRole: "player" };
    const rounds = await roundMoneyShownTo(viewer, r.e.eventId);
    const view = await moneyShownTo(viewer, r.e.eventId);
    // As `/me/money` works it from the round rows it already holds (design, cure 1, step 3).
    const roundWaits = rounds.rounds.some((round) => (round as { potWaits?: boolean }).potWaits === true);
    return bare(wordsOnThePage(renderToStaticMarkup(createElement(MoneyClient, { view, roundWaits } as Parameters<typeof MoneyClient>[0]))));
  }

  return { casualMatch, casualStroke, twoMatches, casualPairs, secondGame, setCards, finish, untick, concede, paid, codeCard, codeHoles, closedAt, record, payments, storedCards, storedHoles, concededBy, keptBy, moneyCard, settleUp, stands, moneyOf, bare };
}
