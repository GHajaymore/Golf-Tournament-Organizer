"use client";
import { useRouter, usePathname } from "next/navigation";
import { boardRoundHref } from "@/lib/domain/board-views";
import { useKeepingPreview } from "@/lib/use-keeping-preview";

/**
 * "Which round am I looking at?" — on whichever screen is asking.
 *
 * Every screen that shows one round at a time reads `?round=<stageId>` and
 * falls back to the active one. The control that sets it was written twice and
 * both copies were wrong:
 *
 *   - Side games rendered the picker `disabled`. It listed all four rounds of
 *     a four-round event, showed the current one, and could not be changed —
 *     while the page it sat on supported `?round=` perfectly. The only way to
 *     see another round's pots was to edit the URL.
 *   - The pot card's own picker worked, and navigated to a HARD-CODED
 *     `/prizes?round=…`. That card is rendered on Side games too, so choosing
 *     a round there threw the organizer onto Prizes & payouts — a different
 *     screen, showing the club's money instead of the fourball's.
 *
 * So this one does not know what screen it is on and cannot be told: it reads
 * `usePathname()` and returns there. A picker that never names a destination
 * cannot navigate to the wrong one, and the third screen to need it is correct
 * without anybody remembering the rule.
 */

export interface PickableRound {
  stageId: string;
  label: string;
}

export function RoundPicker({
  rounds,
  activeStageId,
  className = "input",
  style,
  label = "Round",
  id,
  carry,
  ref,
  onPick,
}: {
  rounds: PickableRound[];
  activeStageId: string;
  className?: string;
  style?: React.CSSProperties;
  /** The accessible name. Visible labels are the caller's business. */
  label?: string;
  /** Lets a visible caption name the box with `htmlFor`. */
  id?: string;
  /**
   * A query to carry across the round change (R9a): the redesign preview's own (`stepper=1&build=1`),
   * which a screen shown only while previewed would otherwise lose on the first press. Absent: as ever.
   */
  carry?: string;
  /** The box itself, for a card that gives it the keyboard back. */
  ref?: React.Ref<HTMLSelectElement>;
  /** Told which round was chosen, as the page is asked for it. It never says where to go. */
  onPick?: (stageId: string) => void;
}) {
  const router = useRouter();

  const keep = useKeepingPreview();
  const pathname = usePathname();

  // One round is not a choice. Rendering a select with a single option is a
  // control that looks live and does nothing, which is the fault above in a
  // quieter form.
  if (rounds.length <= 1) return null;

  return (
    <select
      ref={ref}
      id={id}
      className={className}
      style={style}
      aria-label={label}
      // Changes which round is SHOWN, never a record: live in an archived tournament (`archive-read-only.ts`).
      data-reads=""
      /* Says "choosing here navigates": the console crawl waits for the new address before it
         judges the choice, instead of guessing how long the screen takes to load (G577-3). */
      data-view-picker="url"
      value={activeStageId}
      onChange={(e) => {
        onPick?.(e.target.value);
        router.push(keep(boardRoundHref(pathname, e.target.value, carry)));
      }}
    >
      {rounds.map((r) => (
        <option key={r.stageId} value={r.stageId}>
          {r.label}
        </option>
      ))}
    </select>
  );
}
