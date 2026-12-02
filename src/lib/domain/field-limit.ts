/**
 * What an event's own settings say its field holds. Null means open.
 *
 * Pure, and in its own file so `services/limits.ts` (the plan's cap) and
 * `services/waitlist.ts` (the queue) can both ask it without importing each
 * other.
 */
export function fieldLimitOf(event: {
  playerCountMode: string;
  manualPlayerCount: number;
  capacity: number;
}): number | null {
  /**
   * Manual mode wins, because it is the number the organizer typed.
   *
   * `applyManualCount` writes `playerCountMode: "manual"` alongside the count,
   * and from then on `capacity` is a stale registration-era figure that nothing
   * should be measured against.
   */
  const limit = event.playerCountMode === "manual" ? event.manualPlayerCount : event.capacity;
  // Zero or less is "Open" — an unlimited field, where nobody ever waits.
  return limit > 0 ? limit : null;
}
