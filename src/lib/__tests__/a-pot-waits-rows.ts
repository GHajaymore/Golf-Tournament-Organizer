import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PrismaClient } from "@prisma/client";
import { MoneyClient } from "@/components/MoneyClient";
import { OrganizerLedger } from "@/components/OrganizerLedger";
import { RoundMoney } from "@/components/RoundMoney";
import { moneyFor, roundMoneyFor } from "@/lib/services/expenses";
import { moneyShownTo, roundMoneyShownTo, type MoneyViewer } from "@/lib/services/money-shown";
import { settleHalfFor } from "@/lib/services/money-settle";
import { wordsOnThePage } from "./drawn-words";
import type { MoneyEvent, moneyClub } from "./money-fixture";

/**
 * THE ROWS OF "A ROUND WITH MATCHES IS CALLED FINAL WHILE ITS SKINS WAIT" (QA, 2 Jan 2027, 95.2): the two rounds, what is
 * read of them, and the two rules the rows ask. Shared by `a-pot-waits-on-a-players-money.audit.test.ts` (the question) and
 * `a-pot-waits-on-a-players-money-controls.audit.test.ts` (what must hold whichever way the question comes out). No test
 * that existed before reads this file, and `money-fixture.ts` is as it was.
 *
 * Every card here is a 3 on a hole won and a 4 on a hole lost, par 4 throughout, everybody scratch, gross.
 */
/** Ann 2 up with 6 to play: the match is still out. */
export const AFTER_12 = "ABABABABABAA......";
/** Ann 5 up with 3 to play: won 5 and 3. Nobody has played 16, 17 or 18. */
export const AFTER_15 = "ABABABABABAAAAA...";
/** They played on for the skins, and Bea won 16, 17 and 18. */
export const ALL_18 = "ABABABABABAAAAABBB";
const cardOf = (holes: string, side: "A" | "B"): (number | null)[] => [...holes].map((won) => (won === "." ? null : won === side ? 3 : 4));

/** One round of the question, and the two things that can happen to it. */
export interface PotRound {
  e: MoneyEvent;
  stageId: string;
  /** A casual round: nobody signs, nobody closes. */
  casual: boolean;
  /** Ann's and Bea's cards become these holes. Written to the table, as the fixture's first cards are. */
  holesAre: (holes: string) => Promise<void>;
  /** As `setRoundClosed` leaves the round. */
  close: () => Promise<void>;
}

/** What the two services say of the round: the round's own row of `roundMoneyFor`, beside `moneyFor`'s `gamesWait`. */
export interface Figures {
  final: boolean;
  provisional: boolean;
  /** The row says itself that a pot of it waits: its page then says "so far", and the figure is not the last word. */
  potWaits: boolean;
  matches: [total: number, over: number];
  yourTotalCents: number;
  /** The round's `standing`, by name, in cents. Nobody at nothing is in it. */
  standing: Record<string, number>;
  gamesWait: boolean;
}

/** The three pages as a person reads them, and whether each ledger holds a list. */
export interface Pages {
  /** `RoundMoney`, as `/me/money` draws it for Ann. */
  pots: string;
  /** `MoneyClient`, Ann's. */
  money: string;
  /** `OrganizerLedger`. */
  ledger: string;
  moneyHasAList: boolean;
  ledgerHasAList: boolean;
}

const SAYS_IT_IS_NOT_THE_LAST_WORD = ["is not final yet", "Nothing settled yet", "still to play", "Still being played", "provisional until the round is closed"];
const THE_LAST_WORD = ["You're square", "You're up", "You're down", "You're owed", "You owe", "no pot changed hands", "already square", "Everyone's square"];
const A_SIGNED_FIGURE = /[+\u2212-]\$\d+\.\d\d/g;

/** What a page says as a result, and what it says of anything still waiting. */
export function readOf(words: string): { claims: string[]; waits: string[] } {
  return {
    claims: [...THE_LAST_WORD.filter((said) => words.includes(said)), ...(words.match(A_SIGNED_FIGURE) ?? [])],
    waits: SAYS_IT_IS_NOT_THE_LAST_WORD.filter((said) => words.includes(said)),
  };
}

/** THE RULE OF A PAGE: every result it prints with nothing on it saying that a game waits. Asked only where one does wait. */
export const lastWordWithNoWait = (words: string): string[] => {
  const { claims, waits } = readOf(words);
  return waits.length > 0 ? [] : claims;
};

/**
 * THE RULE OF THE FIGURES, asked of two reads of one round: every figure the first read gave on a round it called final that
 * the second no longer gives. A first read that did not call the round final, or whose row said a pot of it waits, is held to nothing. Whether the ledger said a
 * game waited, and whether the row said provisional, are in the words, for whoever grades it.
 */
export function calledFinalThenChanged(before: Figures, after: Figures): string[] {
  if (!before.final || before.potWaits) return [];
  const beside = `${before.gamesWait ? "the ledger said a game waits" : "the ledger said nothing waits"}${before.provisional ? ", the row said provisional" : ""}`;
  const names = [...new Set([...Object.keys(before.standing), ...Object.keys(after.standing)])].sort();
  return [
    ...names
      .filter((name) => (before.standing[name] ?? 0) !== (after.standing[name] ?? 0))
      .map((name) => `${name} stood at ${before.standing[name] ?? 0} cents on a round called final (${beside}), and stands at ${after.standing[name] ?? 0} now`),
    ...(before.yourTotalCents === after.yourTotalCents ? [] : [`Ann's total read ${before.yourTotalCents} cents on a round called final (${beside}), and reads ${after.yourTotalCents} now`]),
  ];
}

export function potWaitsRows(prisma: PrismaClient, club: ReturnType<typeof moneyClub>, tag: string) {
  const bare = (words: string) => words.split(`${tag} `).join("");
  const draw = (page: ReactElement) => bare(wordsOnThePage(renderToStaticMarkup(page)));

  const setCards = async (e: MoneyEvent, matchId: string, holes: string) => {
    for (const slot of ["A", "B"] as const) {
      const strokes = JSON.stringify(cardOf(holes, slot));
      await prisma.matchScorecard.upsert({ where: { matchId_slot: { matchId, slot } }, create: { eventId: e.eventId, matchId, slot, strokes }, update: { strokes } });
    }
  };
  /** $9 each from Ann and Bea: an $18 pot. `groupKey` "" is the field's own pot. */
  const skins = (e: MoneyEvent, stageId: string, groupKey: string) =>
    prisma.skinsPot.create({
      data: { eventId: e.eventId, stageId, net: false, scope: "full", groupKey, buyInCents: 900, entrants: { create: [{ playerId: e.id.Ann, confirmed: true }, { playerId: e.id.Bea, confirmed: true }] } },
    });
  const closes = (stageId: string) => async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  };

  /** (a) A CASUAL MATCH of two, kept on gross cards, with $9 skins; and $10 on the match where asked. */
  async function casualMatch(o: { matchBet: boolean; holes?: string }): Promise<PotRound> {
    const e = await club.event({ shape: "match" });
    // A match is between two: the fixture's other two are not in this round.
    await prisma.player.deleteMany({ where: { id: { in: [e.id.Cat, e.id.Dot] } } });
    const holes = o.holes ?? AFTER_15;
    const { stageId, matchIds } = await e.singles([["Ann", "Bea", holes]], { scoreInput: "gross-cards" });
    await setCards(e, matchIds[0], holes);
    await skins(e, stageId, "");
    if (o.matchBet) await e.game(stageId, "match");
    return { e, stageId, casual: true, holesAre: (next) => setCards(e, matchIds[0], next), close: closes(stageId) };
  }

  /**
   * (b) A TOURNAMENT'S SINGLES kept on gross cards: Ann v Bea and Cat v Dot, both won 5 and 3, and Ann's and Bea's own $9
   * skins, a group's game ("Our two"). Not the field's ticked pot, unless `field` asks for it: there the stakes are in the
   * organizer's hand (`stakesInHand`), which is a list of its own in the ledger. `signedOff`: both results confirmed,
   * which is what a match has where a stroke card has a signature (Rule 3.2: a match's card is agreed, not certified).
   */
  async function tournamentSingles(o: { signedOff: boolean; field?: boolean }): Promise<PotRound> {
    const e = await club.event();
    const { stageId, matchIds } = await e.singles(
      [
        ["Ann", "Bea", AFTER_15],
        ["Cat", "Dot", AFTER_15],
      ],
      { scoreInput: "gross-cards" },
    );
    await setCards(e, matchIds[0], AFTER_15);
    await setCards(e, matchIds[1], AFTER_15);
    if (o.signedOff) await prisma.match.updateMany({ where: { stageId }, data: { scoreStatus: "confirmed" } });
    await skins(e, stageId, o.field ? "" : "Our two");
    return { e, stageId, casual: false, holesAre: (next) => setCards(e, matchIds[0], next), close: closes(stageId) };
  }

  async function figures(r: PotRound): Promise<Figures> {
    const view = await roundMoneyFor(r.e.eventId, r.e.email("Ann"));
    const row = view.rounds.find((round) => round.stageId === r.stageId);
    const ledger = await moneyFor(r.e.eventId, r.e.email("Ann"), { isStaff: true });
    return {
      final: row?.final ?? false,
      provisional: row?.provisional ?? false,
      potWaits: row?.potWaits ?? false,
      matches: [row?.matchesTotal ?? 0, row?.matchesOver ?? 0],
      yourTotalCents: view.yourTotalCents,
      standing: Object.fromEntries((row?.standing ?? []).map((s) => [bare(s.name), s.netCents])),
      gamesWait: ledger.gamesWait,
    };
  }

  /**
   * The views are read as the pages read them (`money-shown.ts`): Ann as a player, and the desk. And each page is handed what
   * its own page hands it about a round called final while a pot of it waits (design of 2 Jan 2027, cure 1, steps 3 and 4):
   * `/me/money` works it from the round rows it already holds, and the organizer's ledger is told by `settleHalfFor`.
   * Written before the build, so each is read through a cast: `RoundMoneyRow.potWaits`, the `roundWaits` prop of `MoneyClient`
   * and of `OrganizerLedger`, and `roundWaits` in what `settleHalfFor` answers. Until they exist the pages are drawn as they were.
   */
  async function pages(r: PotRound): Promise<Pages> {
    const ann: MoneyViewer = { email: r.e.email("Ann"), name: `${tag} Ann`, role: "player", viewRole: "player" };
    const desk: MoneyViewer = { email: r.e.email("Ann"), role: "admin", viewRole: "admin" };
    const rounds = await roundMoneyShownTo(ann, r.e.eventId);
    const mine = await moneyShownTo(ann, r.e.eventId);
    const all = await moneyShownTo(desk, r.e.eventId);
    const annsRoundWaits = rounds.rounds.some((round) => (round as { potWaits?: boolean }).potWaits === true);
    const settle = await settleHalfFor({ eventId: r.e.eventId, email: desk.email, name: "", isStaff: true, moneyMode: "split" });
    const desksRoundWaits = (settle as { roundWaits?: boolean }).roundWaits === true;
    return {
      pots: draw(createElement(RoundMoney, { view: rounds, casual: r.casual })),
      money: draw(createElement(MoneyClient, { view: mine, roundWaits: annsRoundWaits } as Parameters<typeof MoneyClient>[0])),
      ledger: draw(createElement(OrganizerLedger, { view: all, roundWaits: desksRoundWaits } as Parameters<typeof OrganizerLedger>[0])),
      moneyHasAList: mine.transfers.length + mine.settlements.length > 0,
      ledgerHasAList: all.transfers.length + all.settlements.length > 0,
    };
  }

  return { casualMatch, tournamentSingles, figures, pages };
}
