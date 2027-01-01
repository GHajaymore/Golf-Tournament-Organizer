/**
 * A LATE ENTRY WITH EVERY GROUP FULL: one more group, after the last, at the sheet's own interval (the Golf lead, 1 Jan 2027). Nobody
 * else's time moves. A shotgun has no last group: the new one takes a start with nobody on it, at the shotgun's time.
 */
import { addMinutes } from "./draw";
import { drawTimesFrom, minutesOfTeeTime, startStyleOf, type TeeSheet, type TeeSheetGroup } from "./tee-sheet";

export type LateGroup = { ok: true; group: TeeSheetGroup } | { ok: false; says: string };

/** The group, with nobody in it yet. `typed` ("08:45") is the time the desk chose, or "" for the sheet's own next one. */
export function lateGroup(sheet: TeeSheet, holes: number, typed: string): LateGroup {
  const highest = Math.max(sheet.groups.length, ...sheet.groups.map((g) => Number(/^Group (\d+)$/.exec(g.name)?.[1] ?? 0)));
  const name = `Group ${highest + 1}`;
  if (startStyleOf(sheet.startType) === "shotgun") {
    const free = Array.from({ length: holes }, (_, i) => i + 1).find((hole) => !sheet.groups.some((g) => g.startHole === hole));
    if (!free || !sheet.groups[0]) return { ok: false, says: "Every hole has a group starting on it. Re-draw the sheet to make room." };
    return { ok: true, group: { name, startHole: free, time: sheet.groups[0].time, playerIds: [] } };
  }
  // The last time off each tee; the new group goes off the tee that is free first.
  const last = new Map<number, number>();
  for (const g of sheet.groups) {
    const at = minutesOfTeeTime(g.time);
    if (at !== null) last.set(g.startHole, Math.max(at, last.get(g.startHole) ?? 0));
  }
  const tee = [...last].sort((a, b) => a[1] - b[1] || a[0] - b[0])[0];
  if (!tee) return { ok: false, says: "This sheet has no times to follow. Re-draw it to make room." };
  const [startHole, before] = tee;
  const chosen = typed ? minutesOfTeeTime(typed) : before + (drawTimesFrom(sheet.groups).interval ?? 10);
  const hour24 = !sheet.groups.some((g) => /[ap]m/i.test(g.time));
  const words = (at: number) => addMinutes("00:00", at, hour24);
  if (chosen === null || chosen <= before || chosen >= 24 * 60) return { ok: false, says: `Choose a time after ${words(before)}, when the last group goes off.` };
  return { ok: true, group: { name, startHole, time: words(chosen), playerIds: [] } };
}
