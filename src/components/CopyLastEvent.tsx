"use client";
import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cloneEvent } from "@/app/actions/tournament";
import { landingAfterCreate } from "@/lib/domain/after-create";
import { Icon } from "./Icon";
import { CopyDayFields } from "./CopyDayFields";
import { CopySeasonField, useCopySeason } from "./CopySeasonField";
import { inWords } from "@/lib/press-in-words";
import type { CopySeasonAsk } from "@/lib/domain/season-entry";
import { useKeepingPreview } from "@/lib/use-keeping-preview";
import { COPY_WORDS } from "@/lib/domain/copied-course";

/**
 * "COPY LAST EVENT" — the secretary's home (the panel's item 4, 2026-10-24).
 *
 * Most of a club's calendar is last year's calendar again, so the quickest
 * route to the next tournament is the last one, re-dated. One card: which
 * tournament (the last one, unless they pick another), what to call it, and
 * the day it is played. `cloneEvent` does the rest — its format, rounds,
 * allowances, tees policy, flights, side games, entry settings and who sees the
 * board come across; its field, cards, results, money, dates and links never
 * do — and dates the entry window and the rounds from the day picked, against
 * the club's own today.
 *
 * Offered only to somebody who may copy (`canEdit`); the page decides, and the
 * action asks again.
 */
export function CopyLastEvent({
  copyable,
  today,
  filled = true,
}: {
  /** `courseNote`: which card the copy plays when it is not the source's (`copyCourseNote`), or "". */
  copyable: { id: string; name: string; startOn: string; isCup?: boolean; courseNote?: string; season?: CopySeasonAsk }[];
  /** Today at the club — the earliest day the copy may be given. */
  today: string;
  /** Drawn filled (the screen's one primary). False where the new Home is shown: its Dock holds the filled press, and this is outlined (K7, H2). */
  filled?: boolean;
}) {
  const fid = useId();
  const router = useRouter();

  const keep = useKeepingPreview();
  const [sourceId, setSourceId] = useState(copyable[0]?.id ?? "");
  const source = copyable.find((e) => e.id === sourceId) ?? copyable[0];
  const [name, setName] = useState(source?.name ?? "");
  const [startOn, setStartOn] = useState("");
  const [endOn, setEndOn] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const season = useCopySeason(source?.season, source?.id ?? "", startOn);
  if (!source) return null;

  const missing = !name.trim() ? "Name the copy first." : !startOn ? "Pick the day it is played." : season.missing;

  return (
    // Copying MAKES a new tournament and never changes this one, so it stays usable on an
    // archived tournament's dashboard (`archive-read-only.ts`, the `data-new-tournament` mark).
    <section aria-label="Copy last event" className="card elev-sm" data-new-tournament="" style={{ marginBottom: 16, gap: 10 }}>
      <div>
        <span className="card-kicker">Copy last event</span>
        <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.5 }}>
          Starts the next one from {source.name.trim() || "that tournament"}: its format, rounds, allowances, tees,
          {/* A cup's two flights are its teams, picked from its players: it has no flights to name. */}
          {source.isCup ? "" : " the rule for flights (the flights are made again from the new field),"} side games, entry settings and who sees the board.{" "}
          {COPY_WORDS.neverIts} Its entry window and rounds move with the day you pick.
        </p>
        {/* Which card the copy plays, said BEFORE the press (`copied-course.ts`): an older card, or a course no longer there. */}
        {source.courseNote && (
          <p style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.5 }}>{source.courseNote}</p>
        )}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
        {copyable.length > 1 && (
          <div className="field">
            <label htmlFor={`${fid}-from`}>Copy from</label>
            <select
              id={`${fid}-from`}
              className="input"
              value={sourceId}
              onChange={(e) => {
                const next = copyable.find((c) => c.id === e.target.value);
                setSourceId(e.target.value);
                if (next) setName(next.name);
              }}
            >
              {copyable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name.trim() || "Untitled tournament"}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor={`${fid}-name`}>Name of the copy</label>
          <input
            id={`${fid}-name`}
            className="input"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <CopyDayFields startOn={startOn} endOn={endOn} onStartOn={setStartOn} onEndOn={setEndOn} today={today} />
        <CopySeasonField season={season} disabled={pending} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button
          type="button"
          className={filled ? "btn btn-primary" : "btn btn-secondary"}
          style={{ minHeight: 44 }}
          disabled={pending || !!missing}
          onClick={() => {
            setError("");
            startTransition(async () => {
              // An answer that never came back keeps the form and what was chosen, and says the copy may have been made.
              const res = await inWords(() => cloneEvent(source.id, name, { startOn, endOn, countsFor: season.countsFor }), {
                not: "Not copied",
                event: source.id,
                anyEventOpen: true,
              });
              if (!res.ok) {
                setError(res.error ?? "The copy could not be made.");
                return;
              }
              // `cloneEvent` opened the copy; the home is now the copy's.
              router.push(keep(landingAfterCreate("copied")));
              router.refresh();
            });
          }}
        >
          <Icon name="copy" /> {pending ? "Copying…" : "Create the copy"}
        </button>
        {!pending && missing && (
          <span className="text-muted" style={{ fontSize: 13 }}>
            {missing}
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="form-error" style={{ margin: 0 }}>
          {error}
        </p>
      )}
    </section>
  );
}
