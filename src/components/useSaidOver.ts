"use client";
import { useStateHere } from "./useStateHere";
import { sameHole, type AnyHole, type SaidOver } from "@/lib/domain/card-write";

/**
 * THE PRESSES HERE THAT ARE NOT ON THE CARD (24 Dec 2026). A press may reach the club, its answer be lost, and somebody else change
 * that hole before it goes again. The club has it already, so nothing is written: what stands is drawn here, and the person is
 * told (`changedElsewhereWords`) until they press that hole again. Said of the hole as it is drawn NOW, so a hole that is changed
 * once more meanwhile is named with its last score, and one that has come back to what they pressed is said no more.
 */
export function useSaidOver(cells: readonly (AnyHole | null)[]) {
  const [told, setTold] = useStateHere<SaidOver[]>([]);
  return {
    over: told.flatMap((h): SaidOver[] => {
      const now = cells[h.index] ?? null;
      return sameHole(h.mine, now) ? [] : [{ ...h, now }];
    }),
    add: (changed: readonly SaidOver[] | undefined): void => {
      if (changed && changed.length > 0) setTold((was) => [...was.filter((h) => !changed.some((c) => c.index === h.index)), ...changed].sort((a, b) => a.index - b.index));
    },
    pressed: (hole: number): void => setTold((was) => (was.some((h) => h.index === hole) ? was.filter((h) => h.index !== hole) : was)),
  };
}
