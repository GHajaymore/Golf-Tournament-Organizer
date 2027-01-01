"use client";
import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cloneEvent } from "@/app/actions/tournament";
import { landingAfterCreate } from "@/lib/domain/after-create";
import { COPY_WORDS } from "@/lib/domain/copied-course";
import { CopyDayFields } from "../CopyDayFields";
import { CopySeasonField, useCopySeason } from "../CopySeasonField";
import { inWords } from "@/lib/press-in-words";
import type { CopySeasonAsk } from "@/lib/domain/season-entry";
import { Icon } from "../Icon";
import { useKeepingPreview } from "@/lib/use-keeping-preview";

/**
 * COPY THIS ONE (R5b): with the one create drawn on Tournaments, the switcher's "Start from an earlier tournament" is
 * gone, and the home's Copy last event copies only the last. So each row an organizer may copy carries its own press,
 * through the existing `cloneEvent` (no new action): a name, the first day (`CopyDayFields`, the one asking), and the
 * copy lands where a copy always has (the dashboard). A refusal is said where the press was.
 */
export function CopyThisEvent({ eventId, eventName, seasons }: { eventId: string; eventName: string; seasons: CopySeasonAsk | undefined }) {
  const fid = useId();
  const router = useRouter();

  const keep = useKeepingPreview();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [startOn, setStartOn] = useState("");
  const [endOn, setEndOn] = useState("");
  const [refusal, setRefusal] = useState("");
  const [pending, startTransition] = useTransition();
  const season = useCopySeason(seasons, eventId, startOn);
  if (!open) {
    return (
      <button
        type="button"
        className="btn btn-secondary"
        style={{ fontSize: 13, padding: "3px 10px", marginTop: 6 }}
        aria-expanded={false}
        aria-label={`Copy ${eventName || "this tournament"}`}
        onClick={() => setOpen(true)}
      >
        <Icon name="plus" /> Copy
      </button>
    );
  }
  return (
    <div className="card" style={{ gap: 8, padding: "10px 12px", marginTop: 6, fontWeight: 400 }} data-copy-this={eventId}>
      <div className="field">
        <label htmlFor={`${fid}-name`}>Name of the copy</label>
        <input
          id={`${fid}-name`}
          className="input"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setRefusal("");
          }}
        />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
        <CopyDayFields startOn={startOn} endOn={endOn} onStartOn={setStartOn} onEndOn={setEndOn} />
        <CopySeasonField season={season} disabled={pending} />
      </div>
      <p className="text-muted" data-copy-takes style={{ fontSize: 13, margin: 0, minWidth: 0, overflowWrap: "anywhere" }}>
        {COPY_WORDS.takes}
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending || !name.trim() || !startOn || !!season.missing}
          onClick={() =>
            startTransition(async () => {
              setRefusal("");
              const res = await inWords(() => cloneEvent(eventId, name, { startOn, endOn, countsFor: season.countsFor }), {
                not: "Not copied",
                event: eventId,
                anyEventOpen: true,
              });
              if (res.ok) router.push(keep(landingAfterCreate("copied")));
              else setRefusal(res.error ?? "That could not be copied.");
            })
          }
        >
          {pending ? "Copying…" : "Create the copy"}
        </button>
        <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {refusal && (
        <p className="form-error" role="alert" data-copy-refusal style={{ margin: 0 }}>
          {refusal}
        </p>
      )}
      {!pending && (!name.trim() || !startOn || season.missing) && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {!name.trim() ? "Give the copy a name." : !startOn ? "Choose the first day: the entry window and rounds move with it." : season.missing}
        </p>
      )}
    </div>
  );
}
