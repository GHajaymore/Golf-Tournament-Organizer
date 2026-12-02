import { Icon } from "../Icon";

/**
 * WHAT THE PLAN KEEPS, said before the tournament exists, not after it finishes (lifted from `CreateFirstTournament`,
 * R5 commit 1, markup unchanged). A club that loses its member-guest results the next morning was not warned enough,
 * and burying this in a settings screen would be the same as not saying it. `retention` is `retentionNotice(...)`'s
 * answer, or null where the plan keeps everything (nothing is drawn).
 */
export function RetentionNotice({ retention, planName }: { retention: string | null; planName: string }) {
  if (!retention) return null;
  return (
    <div
      style={{
        display: "flex",
        gap: 8,
        alignItems: "flex-start",
        padding: "10px 12px",
        borderRadius: 8,
        background: "var(--color-danger-bg)",
        border: "1px solid color-mix(in srgb, var(--color-danger) 40%, transparent)",
      }}
    >
      <Icon name="warning-circle" style={{ color: "var(--color-danger)", fontSize: 15, marginTop: 1 }} />
      <p style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
        <b>On the {planName} plan:</b> {retention}
      </p>
    </div>
  );
}
