import Link from "@/components/RoomLink";
import type { ScopeLock } from "@/lib/domain/tournament-status";

/**
 * WHY A COMPLETED CUP'S LINEUP AND POINTS ARE SHUT, SAID BESIDE THEM (B56).
 *
 * Once the cup is completed its result is final (Rule 20.2e), so the lineup's and the points' controls are greyed; the
 * page's banner may be off the screen, so the machine's own reason and way out are said here too, and each greyed control
 * names this sentence with `aria-describedby` (`a-greyed-control-says-why.test.tsx`). `lock` is the cup scope read
 * COMPLETION-ONLY (`completionLockFor(eventId, "cup")`), the same reading the actions ask (`refuseIfCompleted`).
 */
export function CupDayLock({ id, lock, what }: { id: string; lock: ScopeLock; what: string }) {
  return (
    <p id={id} data-lock-why="" style={{ margin: 0, flexBasis: "100%", fontSize: 14, lineHeight: 1.5 }}>
      {lock.because}{" "}
      <Link href={lock.wayOut.href} style={{ color: "var(--color-accent-200)", fontWeight: 600 }}>
        {lock.wayOut.says}
      </Link>{" "}
      to {what}.
    </p>
  );
}
