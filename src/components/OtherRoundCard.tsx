"use client";
import { useState } from "react";
import Link from "next/link";

/**
 * THE WAY TO THE PLAYER'S CARD IN ANOTHER ROUND, over or under the card (H9 F1, 13 Dec 2026).
 *
 * Drawn in both places, and shown in one. Where the page opened with it, it is over the card: somebody come to play
 * Round 2 must read it before they type on Round 1. Where a save brought it (the last hole filled the card), it comes up
 * UNDER the card, because anything put in above moves Certify down under a thumb already on its way.
 */
export function OtherRoundCard({ place, offer }: { place: "over" | "under"; offer: { text: string; press: string; href: string } | null }) {
  const [openedWithIt] = useState(offer !== null);
  if (!offer || openedWithIt !== (place === "over")) return null;
  return (
    <section
      className="card elev-sm"
      aria-label="Your card in another round"
      style={{ gap: 8, margin: place === "over" ? "0 0 14px" : "14px 0 0" }}
    >
      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>{offer.text}</p>
      <Link className="btn btn-secondary" href={offer.href} style={{ minHeight: 44, alignSelf: "flex-start" }}>
        {offer.press}
      </Link>
    </section>
  );
}
