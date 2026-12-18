"use client";
import { useState } from "react";
import Link from "next/link";

export type OtherRoundOffer = { text: string; press: string; href: string };

/**
 * THE WAY TO THE PLAYER'S OTHER ROUNDS, over or under the card (H9 F1, 13 Dec 2026): one section, with a line and a press for
 * each. On a 36-hole day that is the other round; with three in a day, from the middle one, the one before and the one after.
 *
 * Drawn in both places, and shown in one. Where the page opened with it, it is over the card: somebody come to play
 * Round 2 must read it before they type on Round 1. Where a save brought it (the last hole filled the card), it comes up
 * UNDER the card, because anything put in above moves Certify down under a thumb already on its way.
 */
export function OtherRoundCard({ place, offers }: { place: "over" | "under"; offers: readonly OtherRoundOffer[] }) {
  const [openedWith] = useState(() => new Set(offers.map((o) => o.href)));
  const here = offers.filter((o) => openedWith.has(o.href) === (place === "over"));
  if (here.length === 0) return null;
  return (
    <section
      className="card elev-sm"
      aria-label="Your card in another round"
      style={{ gap: 8, margin: place === "over" ? "0 0 14px" : "14px 0 0" }}
    >
      {here.map((o) => (
        <div key={o.href} style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}>{o.text}</p>
          <Link className="btn btn-secondary" href={o.href} style={{ minHeight: 44, alignSelf: "flex-start" }}>
            {o.press}
          </Link>
        </div>
      ))}
    </section>
  );
}
