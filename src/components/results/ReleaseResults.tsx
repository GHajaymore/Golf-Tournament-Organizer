import Link from "@/components/RoomLink";
import type { ReleaseView } from "@/lib/domain/release-results";

/**
 * WHERE THE RESULTS STAND, on the redesigned Results (R12; page 79, part 4). It says what `releaseView` decided and writes nothing.
 * The verb is the Dock's, as the event's one job; Reopen is a quiet press in its own row, and both lead to where the machine asks.
 * A server file: it imports only a link and a type.
 */
export function ReleaseResults({ view }: { view: ReleaseView }) {
  return (
    <section data-release-results={view.kind} aria-label="Releasing the results" style={{ minWidth: 0 }}>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, maxWidth: "62ch" }}>{view.says}</p>
      {view.kind === "final" && view.reopen && (
        <div className="r-quiet">
          <Link href={view.reopen.href} className="r-press">
            {view.reopen.label}
          </Link>
        </div>
      )}
    </section>
  );
}
