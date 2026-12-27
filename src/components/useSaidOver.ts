"use client";
import { useStateHere } from "./useStateHere";
import { sameHole, type AnyHole, type SaidOver } from "@/lib/domain/card-write";

const ONE_CARD = "";
/** What is waiting to be read, card by card, as the screen that keeps it holds it. */
export type ToldKept = ReturnType<typeof useStateHere<Record<string, SaidOver[]>>>;

/**
 * THE PRESSES HERE THAT ARE NOT ON THE CARD (24 Dec 2026). A press may reach the club, its answer be lost, and somebody else change
 * that hole before it goes again. The club has it already, so nothing is written: what stands is drawn here, and the person is
 * told (`changedElsewhereWords`) until they press that hole again. Said of the hole as it is drawn NOW, so a hole that is changed
 * once more meanwhile is named with its last score, and one that has come back to what they pressed is said no more.
 */
export function useSaidOver(cells: readonly (AnyHole | null)[]) {
  const said = useSaidOverCards(() => cells);
  return {
    over: said.of(ONE_CARD),
    add: (changed: readonly SaidOver[] | undefined): void => said.add(ONE_CARD, changed ?? []),
    pressed: (hole: number): void => said.pressed(ONE_CARD, hole),
  };
}

/**
 * The same on a screen with several cards: each card's own, by its id. `keptBy`: the screen above that keeps them (its `kept`), where
 * this one goes and comes back.
 */
export function useSaidOverCards(cellsOf: (id: string) => readonly (AnyHole | null)[], keptBy?: ToldKept) {
  const here = useStateHere<Record<string, SaidOver[]>>({});
  const kept = keptBy ?? here;
  const [told, setTold] = kept;
  return {
    kept,
    of: (id: string): SaidOver[] =>
      (told[id] ?? []).flatMap((h): SaidOver[] => {
        const now = cellsOf(id)[h.index] ?? null;
        return sameHole(h.mine, now) ? [] : [{ ...h, now }];
      }),
    add: (id: string, changed: readonly SaidOver[]): void => {
      if (changed.length === 0) return;
      setTold((was) => ({ ...was, [id]: [...(was[id] ?? []).filter((h) => !changed.some((c) => c.index === h.index)), ...changed].sort(({ index: hole }, { index: next }) => hole - next) }));
    },
    pressed: (id: string, hole: number): void =>
      setTold((was) => (was[id]?.some((h) => h.index === hole) ? { ...was, [id]: was[id].filter((h) => h.index !== hole) } : was)),
  };
}
