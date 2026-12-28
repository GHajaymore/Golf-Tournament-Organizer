"use client";
import Link from "@/components/RoomLink";
import { useState } from "react";
import { setRoundClosed } from "@/app/actions/tournament";
import { bringIntoView } from "@/lib/bring-into-view";
import type { CutNow } from "@/lib/services/cut-now";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { RoundCloseAsk } from "./RoundCloseAsk";
import { useAction } from "./useAction";

/**
 * A SCORE WAS CORRECTED AFTER THE CUT, AND THE CUT WOULD NOW FALL DIFFERENTLY (hunt H3, F7). Who comes in and who goes
 * out, by name, and the one press that makes it again: for a cut on cards, the round marked finished again
 * (`applyStrokeCut`); for a cut on a round robin's table, the round's cards given out again, on Tee times & draw.
 * The committee presses it, not the app: a player told they are in the round may be on their way to the tee.
 */
export function CutOutOfStepCard({
  cut,
  filled,
}: {
  cut: CutNow;
  /** Drawn filled (the screen's one primary). False where the new Home is shown: its Dock holds the filled press, and this is outlined (K7, H2). */
  filled: boolean;
}) {
  const { pending, error, setError, startTransition } = useAction();
  const [asking, setAsking] = useState("");
  const again = (confirmUnsigned = false) =>
    startTransition(async () => {
      setError("");
      setAsking("");
      const res = await setRoundClosed(cut.feederId, true, confirmUnsigned);
      if (res.needsUnsignedConfirm) setAsking(res.error ?? "");
      else if (!res.ok) setError(res.error ?? "Couldn't save that.");
    });
  const byTable = cut.kind === "table";

  return (
    <section aria-label="The cut no longer matches the scores" className="card elev-sm" style={{ marginBottom: 16, gap: 10, borderColor: "var(--color-accent-700)" }}>
      <span className="card-kicker">The cut</span>
      <p style={{ margin: 0, fontSize: 16, fontWeight: 600, lineHeight: 1.4 }}>
        The cut into {cut.nextName} no longer matches the {cut.feederName} scores.
      </p>
      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>On the scores as they stand now, {cut.says}</p>
      {cut.tied && !byTable ? (
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
          To settle it, untick &ldquo;This round is finished&rdquo; for {cut.feederName} on <Link href="/stages">Rounds &amp; formats</Link>. The cut card then
          comes back here with the tie to record.
        </p>
      ) : byTable ? (
        cut.nextUnplayed ? (
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
            Give out {cut.nextName}&rsquo;s cards again on <Link href={`/foursomes?round=${cut.nextId}`}>Tee times &amp; draw</Link> to make the cut on
            these scores.
          </p>
        ) : (
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
            {cut.nextName} has scores in it, so its cards are not given out again. To put a player in, enter their card on{" "}
            <Link href={`/entry?round=${cut.nextId}`}>Score entry</Link>.
          </p>
        )
      ) : (
        <div>
          <ConfirmButton
            className={filled ? "btn btn-primary" : "btn btn-secondary"}
            icon="check-circle"
            label="Make the cut again"
            title={`Make the cut after ${cut.feederName} again`}
            confirmLabel="Make the cut"
            note={`${cut.nextName} cards go to those who are through now. A card somebody has already played on is kept.`}
            disabled={pending || !!asking}
            onConfirm={() => again()}
            style={{ minHeight: 44 }}
          />
        </div>
      )}
      <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>Until then {cut.nextName} is played by the players the first cut sent through.</p>
      {asking && <RoundCloseAsk question={asking} pending={pending} onClose={() => again(true)} onKeepOpen={() => setAsking("")} />}
      {error && (
        <p className="form-error" role="alert" ref={bringIntoView}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </section>
  );
}
