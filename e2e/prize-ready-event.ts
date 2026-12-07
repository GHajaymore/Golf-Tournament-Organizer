import * as rf from "./rounds-fixture";

/**
 * AN EVENT WHOSE PLAY IS OVER, for a spec that awards prizes (walk A, WA-1: an award waits for the result).
 *
 * The shared e2e event is live with a card part-way out, so `setPrizeWinner` refuses an award on it, rightly. A spec that
 * awards makes its own: launched, one round, every round closed (the machine's "play over"), invented names, and nothing
 * on it that another spec reads. `rf.dropClub(mark)` removes it.
 */
export async function playOverEvent(mark: string, players = 4) {
  const club = await rf.makeClub(mark);
  const made = await rf.makeEvent(club, "Spring Medal", { status: "live", stages: [{}], players, event: { launchedAt: new Date() } });
  await rf.prisma.stage.updateMany({ where: { eventId: made.event.id }, data: { closedAt: new Date() } });
  return { club, ...made };
}
