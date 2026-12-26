"use client";
import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import { saveScorecard } from "@/app/actions/tournament";
import type { RoundCardsOnThePage } from "@/lib/domain/kept-copies";
import { mayHaveKept, refusalOf, type KeptReader } from "@/lib/domain/pending-card";
import { ordered } from "@/lib/domain/save-order";
import { untilItComes } from "@/lib/until-it-comes";
import type { RoundCardDoor } from "./KeptCards";
import { KeptListComing } from "./KeptListComing";
import { onKeptChange } from "./usePendingCard";

/**
 * The list is a file of its own, asked for only by a phone that holds something for it: My card is opened on a course with one bar of
 * signal, and nearly every phone holds nothing. With no signal it asks again until it comes (nothing could be sent before that
 * either), and it never opens the page again under a card. A wait of five seconds is said (`KeptListComing`).
 */
const KeptList = dynamic(() => untilItComes(() => import("./KeptCards").then(({ KeptCards }) => KeptCards), { gone: async () => false }));

/** The signed-in door, as a partner's card goes through it (`GroupScoring`), for one with no card on the page to send it. */
const signedIn: RoundCardDoor = async ({ stageId, playerId, card, read, pickUps, readPickUps, from }) => {
  const res = await saveScorecard(stageId, playerId, card, undefined, read, { pickUps, readPickUps, drawnFor: { stageId, playerId }, from });
  if (res.ok) return { ok: true, card: res.stored, pickUps: res.storedPickUps, ...ordered(res) };
  return res.refused ? { ...refusalOf(res, res.refused), certified: res.certified } : { ok: false, error: res.conflict.words, card: res.conflict.strokes, pickUps: res.conflict.pickUps, ...ordered(res) };
};

/**
 * MY CARD'S LIST OF WHAT THIS PHONE HOLDS FOR A PLAYER IT KEEPS NO CARD FOR NOW (24 Dec 2026), and what the club answered: `KeptCards`,
 * for the cards of a round. The page says which cards it draws; those are sent from there. `children`: whatever that page draws, a
 * card or none. The list stands above it, for what this phone holds may be for a player who is not in the group now.
 */
export function KeptRoundCards({ cards, children, ...list }: { reader: KeptReader | null; zone: string; locale: string; cards: RoundCardsOnThePage; children: ReactNode }) {
  // Once asked for it stays: what the club answered is read there after the copy itself has gone.
  const [asked, setAsked] = useState(false);
  const { drawn } = cards;
  useEffect(() => {
    const look = (): void => {
      try {
        if (mayHaveKept(drawn, localStorage)) setAsked(true);
      } catch {
        // A phone that will not be read lists nothing.
      }
    };
    look();
    return onKeptChange(look);
  }, [drawn]);
  return (
    <>
      {asked ? (
        <KeptListComing>
          <KeptList {...list} cards={{ ...cards, send: signedIn }} />
        </KeptListComing>
      ) : null}
      {children}
    </>
  );
}
