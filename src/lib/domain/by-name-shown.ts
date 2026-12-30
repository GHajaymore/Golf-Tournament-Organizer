/**
 * NAMES IN THE ORDER A PERSON LOOKS FOR THEM: A to Z as the name is shown (ruling 5 of sheet h, 28 Dec 2026: "she looks
 * for a name in a pile; nobody knows the order cards were made"). One comparer for the close's names (`cardsAtTheClose`),
 * the list of cards returned (`cardsReturned`) and the Check cards list (`reviewCards`), in a FIXED locale so the server,
 * a phone and a test agree whatever language the machine speaks; case and accents do not split two spellings of one name
 * apart.
 *
 * In a file of its own (the code review of 28 Dec 2026): Score entry asks it for the Check cards list, and beside the
 * close's rule it brought that rule and the three files behind it to a screen that never closes a round.
 */
export function byNameShown(a: string, b: string): number {
  return a.localeCompare(b, "en", { sensitivity: "base" }) || a.localeCompare(b, "en");
}
