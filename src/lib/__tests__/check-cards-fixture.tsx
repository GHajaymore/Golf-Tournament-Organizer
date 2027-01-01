import type { ComponentProps } from "react";
import { CheckCards } from "@/components/entry/CheckCards";
import { checkCards, type CheckCardsFacts } from "@/lib/domain/check-cards";
import type { CardLine, CardsReturned } from "@/lib/domain/cards-returned";
import { WITHDREW_WORDS } from "@/lib/domain/missing-cards";

/** CHECK CARDS & CLOSE AS SCORE ENTRY DRAWS IT, for the tests that render it: the rule's own answer for these facts, in the room's card. */

export const line = (name: string, state: CardLine["state"], holes = state === "none" ? 0 : 18): CardLine => ({ id: `zz-${name.toLowerCase()}`, name: `Zz ${name}`, state, holes });
export const back = (...notReturned: CardLine[]): CardsReturned => ({ returned: [line("Hal", "returned")], notReturned });

export const medal = (over: Partial<CheckCardsFacts> = {}): CheckCardsFacts => ({
  round: "Round 1", kind: "stroke", closeOffered: true, closed: false, locked: "", cards: back(), inSides: false, matches: null,
  held: "", nextRound: "", makesCut: false, league: false, tickGoesWhenOpened: false, ...over,
});

type Round = NonNullable<ComponentProps<typeof CheckCards>["round"]>;
export const onScoreEntry = (facts: Partial<CheckCardsFacts> = {}, over: Partial<Omit<Round, "scoringWindow">> & { scoringWindow?: Partial<Round["scoringWindow"]> } = {}, next: ComponentProps<typeof CheckCards>["next"] = null) => {
  const f = medal(facts);
  return (
    <CheckCards
      round={{ stageId: "r1", label: f.round, check: checkCards(f), withdrawDoor: null, withdrewWords: WITHDREW_WORDS, ...over, scoringWindow: { deadline: "", override: null, today: "2026-10-11", kind: f.kind, ...over.scoringWindow } }}
      next={next}
    />
  );
};
