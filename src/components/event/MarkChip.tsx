import type { Mark } from "@/lib/domain/setup-field";
import { MARK_WORDS } from "@/components/setup/SetupField";

/** A field's mark (`markOf`) as a chip beside its own label, for a box drawn without `SetupField`. Nothing where there is no mark. */
export function MarkChip({ mark }: { mark: Mark | null }) {
  return mark === null ? null : (
    <span
      data-mark={mark}
      style={{ marginLeft: 8, padding: "1px 8px", borderRadius: 999, border: "1px solid var(--color-warning)", color: "var(--color-warning)", fontSize: "0.8125rem", display: "inline-block", maxWidth: "calc(100% - 8px)", boxSizing: "border-box", overflowWrap: "anywhere", fontWeight: 400 }}
    >
      {MARK_WORDS[mark]}
    </span>
  );
}
