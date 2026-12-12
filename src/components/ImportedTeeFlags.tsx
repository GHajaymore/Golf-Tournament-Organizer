import { Icon } from "./Icon";

export type ImportedTeeFlag = { name: string; kind: string; flag: string };

/**
 * THE TEES THE IMPORT COULD NOT TRUST, NAMED (S5 ruling 2).
 *
 * A set the one tee rule refused is saved unrated, so its players play off the index; a questioned one is saved
 * as published. Either way the person who added the course is told here, one line a set, in the words the import
 * returned (`teeFlags`), because a handicap input changed in silence is a fault. It blocks nothing.
 */
export function ImportedTeeFlags({ flags }: { flags: readonly ImportedTeeFlag[] }) {
  const shown = flags.filter((f) => f.kind === "refused" || f.kind === "questioned");
  if (shown.length === 0) return null;
  return (
    <div role="status" data-tee-flags style={{ minWidth: 0, margin: "8px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--color-warning)" }}>
      {shown.map((f, i) => (
        <p key={`${f.name}-${i}`} data-tee-flag={f.kind} style={{ margin: "2px 0 0", minWidth: 0, overflowWrap: "anywhere" }}>
          <Icon name="warning-circle" aria-hidden /> <strong>{f.name}:</strong> {f.flag}
        </p>
      ))}
    </div>
  );
}
