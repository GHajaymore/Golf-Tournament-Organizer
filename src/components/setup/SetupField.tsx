import type { Mark } from "@/lib/domain/setup-field";

/**
 * THE WORDS A SET-UP FIELD'S MARK IS WRITTEN IN (R1a), drawn by the room kit's `SetupRow` and by `MarkChip`.
 *
 * The component this file was named for (`SetupField`, a label, the value, its mark and the way back to the default) had no
 * caller left once the Rounds and Event screens were rebuilt on the room kit (RD-08, 2026-12-14); `SetupRow` is its successor,
 * and the mark is still `markOf`'s answer (`setup-field.ts`): a screen that wants a different mark changes the rule, not these words.
 */

export const MARK_WORDS: Record<Mark, string> = {
  "required-before-launch": "Required before publishing",
  required: "Required",
  default: "Default",
};
