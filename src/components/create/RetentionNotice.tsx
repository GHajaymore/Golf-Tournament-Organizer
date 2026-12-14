/**
 * WHAT THE PLAN KEEPS, said before the tournament exists, not after it finishes (lifted from `CreateFirstTournament`,
 * R5 commit 1). A club that loses its member-guest results the next morning was not warned enough, and burying this in a
 * settings screen would be the same as not saying it. `retention` is `retentionNotice(...)`'s answer, or null where the plan
 * keeps everything (nothing is drawn).
 *
 * ONE QUIET LINE UNDER THE FOUR ANSWERS (RD-06, the UI/UX Lead's RD-01 spec): the words are the plan's own and are said in full;
 * the red box and its warning icon are gone, because nothing here is a refusal.
 */
export function RetentionNotice({ retention, planName }: { retention: string | null; planName: string }) {
  if (!retention) return null;
  return (
    <p className="cr-plan" data-plan-keeps="">
      <b>On the {planName} plan:</b> {retention}
    </p>
  );
}
