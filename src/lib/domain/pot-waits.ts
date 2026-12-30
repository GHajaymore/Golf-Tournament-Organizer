/**
 * WHY A POT WAITS, IN WORDS (row M13; Golf Product Lead, 24 Dec 2026, ruling 2, and 27 Dec 2026, ruling 5).
 *
 * A league week never closed waits, and that is right: the committee takes the cards, and completing the season releases
 * everything. What was missing is the reason. The pot's own card said it; the week view said "provisional" and the season's
 * skins left the week out with no word, so a silent "provisional" all season read as a fault. One sentence, said in each
 * place from the pot's own two answers (`SkinsPotView.cardsNotReturned`, `finalAtTheClose`). Words only: no figure is worked
 * out here, and a pot that waits still shows no amount.
 */

/** What of a pot's state these words are chosen by. */
export interface PotWait {
  inDispute: boolean;
  cardsNotReturned: boolean;
  finalAtTheClose: boolean;
}

/** Said on a provisional pot: what it waits for. */
export function potWaitsWords(pot: PotWait): string {
  if (pot.inDispute) return "Provisional: a card in this pot is in dispute.";
  if (pot.cardsNotReturned) return "Provisional: every hole is in, but not every card is returned yet. The pot is final once they are, or when the round is closed.";
  if (pot.finalAtTheClose) return "Provisional: every hole is in. The pot is final when the round is closed.";
  return "Provisional — some holes have no score yet.";
}

/** Every hole is in, and closing the round is what makes the pot final: the weeks a season names as not counted yet. */
export function waitsForTheClose(pot: PotWait): boolean {
  return !pot.inDispute && (pot.cardsNotReturned || pot.finalAtTheClose);
}

/**
 * By the season's skins, when a week with every hole in is left out because it is not closed. `word` is what the event calls
 * its rounds (`roundWordFor`), `numbers` which of them, in any order. "" when none is left out.
 */
export function notCountedYet(word: string, numbers: readonly number[]): string {
  const weeks = [...new Set(numbers)].sort((a, b) => a - b);
  if (weeks.length === 0) return "";
  if (weeks.length === 1) return `Not counted yet: ${word} ${weeks[0]}. It is not closed.`;
  if (weeks.length === 2) return `Not counted yet: ${word} ${weeks[0]} and ${word} ${weeks[1]}. They are not closed.`;
  return `Not counted yet: ${word}s ${weeks.slice(0, -1).join(", ")} and ${weeks[weeks.length - 1]}. They are not closed.`;
}
