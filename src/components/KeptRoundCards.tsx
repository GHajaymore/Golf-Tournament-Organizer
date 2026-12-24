"use client";
import type { ReactNode } from "react";
import { saveScorecard } from "@/app/actions/tournament";
import { refusalOf } from "@/lib/domain/match-card-base";
import type { KeptReader, RoundCardsOnThePage } from "@/lib/domain/pending-card";
import { ordered } from "@/lib/domain/save-order";
import { KeptCards, type RoundCardDoor } from "./KeptCards";

/** The signed-in door, as a partner's card goes through it (`GroupScoring`), for one with no card on the page to send it. */
const signedIn: RoundCardDoor = async ({ stageId, playerId, card, read, pickUps, readPickUps, from }) => {
  const res = await saveScorecard(stageId, playerId, card, undefined, read, { pickUps, readPickUps, drawnFor: { stageId, playerId }, from });
  if (res.ok) return { ok: true, card: res.stored, pickUps: res.storedPickUps, ...ordered(res) };
  return res.refused ? refusalOf(res, res.refused) : { ok: false, card: res.conflict.strokes, pickUps: res.conflict.pickUps };
};

/**
 * MY CARD'S LIST OF WHAT THIS PHONE HOLDS FOR A PLAYER IT KEEPS NO CARD FOR NOW (24 Dec 2026), and what the club answered: `KeptCards`,
 * for the cards of a round. The page says which cards it draws; those are sent from there. `children`: whatever that page draws, a
 * card or none. The list stands above it, for what this phone holds may be for a player who is not in the group now.
 */
export function KeptRoundCards({ cards, children, ...list }: { reader: KeptReader | null; zone: string; locale: string; cards: RoundCardsOnThePage; children: ReactNode }) {
  return (
    <>
      <KeptCards {...list} cards={{ ...cards, send: signedIn }} />
      {children}
    </>
  );
}
