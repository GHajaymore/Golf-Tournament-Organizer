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

export async function completeAnyway<A extends Answer>(press: (agreedTo?: string) => Promise<A>): Promise<A> {
  const first = await press();
  return first.needsUnplayedConfirm ? press(first.error) : first;
}
