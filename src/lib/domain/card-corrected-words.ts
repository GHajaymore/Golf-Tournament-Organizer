/**
 * WHAT THE COURSES SCREEN SAYS OF MATCHES A CORRECTED CARD DID NOT WORK AGAIN (H13-2, 18 Dec 2026), for both ways to change
 * a card: the editor's Save and the directory's card. Two different things, so two sentences: work still to finish, which the
 * same press finishes, and tournaments that are completed or in a lapsed club's archive, whose results nobody changes as they are.
 */
export interface CardCorrected {
  /** "zz cup, Round 2: A v B", or a round whose prizes and draw were not settled. */
  notFinished?: string[];
  /** Completed or archived tournaments whose match results stay as they were. */
  leftAsTheyWere?: string[];
}

/** The card is saved and some of the work is not done: which, and that the same press finishes it. Empty when all is done. */
export function notFinishedWords({ notFinished = [] }: CardCorrected, press: string): string {
  if (notFinished.length === 0) return "";
  return `The card is saved, but this could not be worked again just now: ${notFinished.join("; ")}. Press ${press} again to finish it.`;
}

/** The completed and archived tournaments left as they were, and the way to change one. Empty when there is none. */
export function leftAsTheyWereWords({ leftAsTheyWere = [] }: CardCorrected): string {
  if (leftAsTheyWere.length === 0) return "";
  return leftAsTheyWere.length === 1
    ? `${leftAsTheyWere[0]} is completed or archived, so its match results stay as they were. To change them: if it is completed, reopen it and save those match cards again. If it is only archived, save this course again once the club has renewed.`
    : `These tournaments are completed or archived, so their match results stay as they were: ${leftAsTheyWere.join("; ")}. To change them: if one is completed, reopen it and save those match cards again. If one is only archived, save this course again once the club has renewed.`;
}
