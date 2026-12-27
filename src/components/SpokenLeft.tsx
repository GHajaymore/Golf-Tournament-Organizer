"use client";
import type { AnyHole } from "@/lib/domain/card-write";
import { spokenLeftTogether, spokenLeftWords, type CardLeft, type LeftOut } from "@/lib/domain/spoken-holes";
import { useSaidOverCards, type ToldKept } from "./useSaidOver";

/**
 * WHAT WAS SAID AND NOT PUT IN, card by card: until that hole is pressed, or reads what was said. Held as every other score that is not
 * on the card is (`useSaidOverCards`), so a hole changed once more is named with its last score. `keptBy`: another's `kept`.
 */
export function useSpokenLeft(cellsOf: (id: string) => readonly (AnyHole | null)[], keptBy?: ToldKept) {
  const said = useSaidOverCards(cellsOf, keptBy);
  return {
    kept: said.kept,
    of: (id: string): LeftOut[] => said.of(id).flatMap(({ index, mine, now }) => (typeof mine === "number" ? [{ hole: index, figure: mine, now }] : [])),
    add: (id: string, left: readonly LeftOut[]): void => said.add(id, left.map(({ hole, figure, now }) => ({ index: hole, mine: figure, now }))),
    pressed: said.pressed,
  };
}

/**
 * The lines themselves, below the card and never beside "Heard" (Golf Product Lead, 26 Dec 2026): there they went with the next press.
 */
export function SpokenLeft({ cards, firstHole }: { cards: readonly CardLeft[]; firstHole: number }) {
  const { together, alone } = spokenLeftTogether(cards, firstHole);
  const lines = [...together, ...alone.map(({ who, left }) => spokenLeftWords(left, firstHole, who))].filter((line) => line !== "");
  return lines.map((line) => (
    <p key={line} role="status" data-spoken-left style={{ fontSize: 14, margin: "8px 0 0", lineHeight: 1.45, overflowWrap: "anywhere" }}>
      {line}
    </p>
  ));
}
