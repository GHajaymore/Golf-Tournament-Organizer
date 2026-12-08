/**
 * THE DEMO CLUB'S MONEY (Ajay, 2026-12-08: "yes add money to the demo club"). Pure: no database, no clock.
 * The writer is `services/demo-money.ts`; the why is `docs/claude/demo-club.md`.
 *
 * WHAT IS HERE IS ONLY WHAT A CLUB WOULD TYPE: the stakes it offers, the holes its contests are on, which group
 * plays which game among themselves, and the bills somebody fronted. No result and no amount anybody is owed is
 * written anywhere: who won a skin, a pot, a contest's money, each player's net and who pays whom are all worked out
 * by the app's own money functions (`skinsPotFor`, `gameNets`, `contestLedger`, `balances`, `settle`) from the demo's
 * cards, at the moment a page is read. So the demo can never show arithmetic the app would not produce.
 *
 * FINAL ONLY, NEVER LIVE (`docs/claude/money.md`). The finished championship carries the lot. The medal playing now
 * carries only what is OFFERED (a skins pot everybody is in, a closest to the pin nobody has won yet), so a visitor
 * sees stakes and never an amount that can still change; the app's sinks withhold it, not this file.
 *
 * Invented players only: every person named is one of `DEMO_FIELD`, addressed by their place in it.
 */

import type { ContestKind } from "./contests";
import type { DerivedKind } from "./derived-games";

/** Which of the tournament's rounds, by position: 0 is Round 1. */
type RoundAt = 0 | 1;

export interface DemoSkinsOffer {
  round: RoundAt;
  net: boolean;
  /** The stake per player, in cents. Everybody in the field is in. */
  buyInCents: number;
}

export interface DemoContestOffer {
  round: RoundAt;
  kind: ContestKind;
  name: string;
  /** 1-based, as a club writes it. */
  hole: number;
  buyInCents: number;
  /**
   * Whether the committee has named a winner. Only on a round that is OVER; the medal's contest stays undecided
   * all day, as a club's does until the last group is in. The winner is read off the cards (`demoContestWinner`),
   * never chosen by hand.
   */
  decided: boolean;
}

export interface DemoGameOffer {
  round: RoundAt;
  kind: DerivedKind;
  /** "" for the field's game; a tee-sheet group's name ("Group 1") for a game among that group only. */
  group: string;
  buyInCents: number;
}

export interface DemoCostOffer {
  /** In the club's own golf words: `{Cart}` is filled by `inClubWords` (a US club rides a cart, a British one a buggy). */
  description: string;
  /** One of `EXPENSE_CATEGORIES`. */
  category: string;
  /** The round it belongs to, or null for the whole outing. */
  round: RoundAt | null;
  /** What it cost each person sharing it, in cents: the bill is this times however many share it. */
  eachCents: number;
  /** Who put it on their card: a place in `DEMO_FIELD`. */
  paidBy: number;
  /** Who shares it: the whole field, or one tee-sheet group (the cart belongs to the three who rode in it). */
  sharedBy: "field" | { group: string };
}

export interface DemoMoneyOffer {
  /** How the tournament keeps its money (`MoneyMode`). */
  moneyMode: "none" | "split";
  /** Who sees side-game amounts on the report (`Event.reportAmounts`). */
  reportAmounts: "players" | "everyone";
  skins: DemoSkinsOffer[];
  contests: DemoContestOffer[];
  games: DemoGameOffer[];
  costs: DemoCostOffer[];
}

/**
 * THE FINISHED CHAMPIONSHIP: everything a club's two-day event settles. The money is SPLIT (who owes whom), and the
 * report shows amounts to everybody, because the people are invented and the point is to be seen.
 */
const FINISHED: DemoMoneyOffer = {
  moneyMode: "split",
  reportAmounts: "everyone",
  skins: [{ round: 1, net: true, buyInCents: 500 }],
  contests: [
    { round: 0, kind: "closest-pin", name: "Closest to the pin, 3rd", hole: 3, buyInCents: 200, decided: true },
    { round: 1, kind: "long-drive", name: "Long drive, 17th", hole: 17, buyInCents: 200, decided: true },
  ],
  games: [
    { round: 0, kind: "twos", group: "", buyInCents: 200 },
    // Side games among the players of one group: the three of them only.
    { round: 0, kind: "birdies", group: "Group 1", buyInCents: 500 },
    { round: 1, kind: "low-net", group: "Group 2", buyInCents: 500 },
  ],
  costs: [
    // The entry fee, which the club captain paid the club for the whole field and is owed back.
    { description: "Entry fees, paid to the club", category: "green-fee", round: null, eachCents: 4000, paidBy: 12, sharedBy: "field" },
    { description: "{Cart}, Group 1", category: "cart", round: 0, eachCents: 2500, paidBy: 2, sharedBy: { group: "Group 1" } },
    { description: "Dinner after the final round", category: "food", round: 1, eachCents: 2800, paidBy: 9, sharedBy: "field" },
  ],
};

/**
 * THE MEDAL PLAYING NOW: stakes only. A skins pot the whole field is in and a closest to the pin with no winner —
 * what a player walking to the first tee is told is riding on it. Its cards start again every day and these rows
 * stay, so the same pot is played for each day; it settles nothing while anybody is still out.
 */
const TODAY: DemoMoneyOffer = {
  moneyMode: "none",
  reportAmounts: "players",
  skins: [{ round: 0, net: true, buyInCents: 500 }],
  contests: [{ round: 0, kind: "closest-pin", name: "Closest to the pin, 7th", hole: 7, buyInCents: 200, decided: false }],
  games: [],
  costs: [],
};

export const DEMO_MONEY = { finished: FINISHED, today: TODAY } as const;

/**
 * WHO WON A CONTEST, READ OFF THE CARDS. No card records who was nearest the pin or longest off the tee, so the demo
 * gives it to whoever scored lowest on that hole — the player who made a two on the par 3, the one who got home in
 * two on the par 5 — and, between equal scores, to the lower handicap, then the earlier place in the field. Null when
 * nobody has a score there.
 */
export function demoContestWinner(
  cards: ReadonlyArray<{ playerId: string; handicap: number; strokes: ReadonlyArray<number | null> }>,
  hole: number,
): string | null {
  let best: { playerId: string; score: number; handicap: number } | null = null;
  for (const c of cards) {
    const score = c.strokes[hole - 1];
    if (typeof score !== "number") continue;
    if (!best || score < best.score || (score === best.score && c.handicap < best.handicap)) {
      best = { playerId: c.playerId, score, handicap: c.handicap };
    }
  }
  return best?.playerId ?? null;
}

/** Who shares a bill: every player, or the players of one tee-sheet group. Ids in, ids out. */
export function demoCostSharers(
  sharedBy: DemoCostOffer["sharedBy"],
  fieldIds: readonly string[],
  groups: ReadonlyArray<{ name: string; playerIds: readonly string[] }>,
): string[] {
  if (sharedBy === "field") return [...fieldIds];
  return [...(groups.find((g) => g.name === sharedBy.group)?.playerIds ?? [])];
}
