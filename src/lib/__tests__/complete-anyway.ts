/**
 * COMPLETE ANYWAY, AS THE BOX SENDS IT (24 Dec 2026): the yes to what completing asks is the question's own words, so a test that says yes
 * has to have been asked. It presses, and where the door asks it presses again with the words it was given. A refusal, or a tournament with
 * nothing to ask about, is answered at the first press and comes back as it is. `press` is the test's own press, handed the words.
 */
interface Answer {
  ok: boolean;
  error?: string;
  needsUnplayedConfirm?: boolean;
}

/** The yes of a page opened before 24 Dec 2026: a bare `true`, whatever its box had shown. */
export const oldPageSays = true as unknown as string;
/** What that page is told: the app's own words for a screen from before the app was updated, typed out here. */
export const OLD_PAGE = "Not completed. TourneyHQ was updated after you opened this screen. Copy anything you need from it, then reload it and do this again.";

export async function completeAnyway<A extends Answer>(press: (agreedTo?: string) => Promise<A>): Promise<A> {
  const first = await press();
  return first.needsUnplayedConfirm ? press(first.error) : first;
}
