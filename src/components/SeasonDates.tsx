"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { dateUndatedRounds } from "@/app/actions/tournament";
import { weekdayOf, isIsoDate, shortDate, INTERVAL_OPTIONS } from "@/lib/domain/round-dates";
import { Icon } from "./Icon";
import { useFormatting } from "./CurrencyProvider";
import { useKeepingPreview } from "@/lib/use-keeping-preview";
import { pressFailure } from "@/lib/domain/shown-event";

/**
 * DATE THE SEASON IN ONE GO — for a tournament whose rounds have no dates.
 *
 * Without a date a round cannot go on a player's availability calendar, so
 * they are shown a list instead — which is what the club saw on its Thursday
 * league (2026-09-19). The fix used to be opening every round and typing its
 * date. This asks two things — the first round's date and how often — and
 * dates every undated round in running order (`planSeasonDates`). Rounds that
 * already have a date are left exactly as they are.
 */
export function SeasonDates({
  undated,
  suggestedStart,
  bare = false,
}: {
  undated: number;
  suggestedStart: string;
  /** Inside another panel (`SetupNotices`), which already says what is missing: the form alone. */
  bare?: boolean;
}) {
  const [start, setStart] = useState(suggestedStart);
  const [every, setEvery] = useState(7);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const keep = useKeepingPreview();
  // The club's own date order — see `shortDate`.
  const { locale } = useFormatting();

  const go = () => {
    setError("");
    setNote("");
    startTransition(async () => {
      try {
        const res = await dateUndatedRounds(start, every);
        if (res.error) {
          setError(res.error);
          return;
        }
        // THE ANSWER STAYS WHERE THE PRESS WAS (2026-10-21). Dating the rounds removes the "N rounds have
        // no date" notice this form sits in, so a note set here was never seen. The page keeps the notice
        // as the success line instead, from these two values, until OK or leaving the screen.
        setNote(`${res.dated} ${res.dated === 1 ? "round" : "rounds"} dated.`);
        if (bare) router.replace(keep(`/stages?dated=${res.dated}&first=${encodeURIComponent(res.first ?? "")}`), { scroll: false });
      } catch (e) {
        // Never the message: a production build blanks it, and said a paragraph about server components here.
        setError(pressFailure(e, "Couldn't date the rounds."));
      }
    });
  };

  /**
   * ONE LINE UNTIL IT IS WANTED (2026-10-16). It sat open above the rounds with
   * a paragraph and three controls — Ajay: the screen is "pretty long specially
   * for multi round tournament". The line says what is missing and opens on a
   * tap; once it has dated something it stays open to say so.
   */
  const [open, setOpen] = useState(false);
  const shown = bare || open || !!note || !!error;

  return (
    <section
      aria-label="Date the rounds"
      className={bare ? undefined : "card elev-sm"}
      style={bare ? { display: "flex", flexDirection: "column", gap: 10 } : { marginBottom: 16, gap: 10 }}
    >
      {!bare && (
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setOpen((o) => !o)}
        className="card-title"
        style={{ display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--color-text)", textAlign: "left", minHeight: 44, width: "100%" }}
      >
        <Icon name="calendar-plus" /> {undated} {undated === 1 ? "round has" : "rounds have"} no date
        <span className="text-muted" style={{ marginLeft: "auto", fontSize: 13, fontWeight: 400, display: "inline-flex", alignItems: "center", gap: 6 }}>
          {shown ? "" : "Date them"} <Icon name={shown ? "caret-up" : "caret-down"} />
        </span>
      </button>
      )}
      {shown && (
      <>
      <p className="text-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
        A round without a day can&rsquo;t go on a player&rsquo;s availability calendar — and if none of them has
        one, players get a plain list instead. Date them all at once; rounds that already have a date are left as
        they are.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
        <div className="field" style={{ width: 172 }}>
          <label htmlFor="season-start">First round on</label>
          <input
            id="season-start"
            className="input"
            type="date"
            value={start}
            disabled={pending}
            onChange={(e) => setStart(e.target.value)}
          />
        </div>
        <div className="field" style={{ width: 150 }}>
          <label htmlFor="season-every">How often</label>
          <select
            id="season-every"
            className="input"
            value={every}
            disabled={pending}
            onChange={(e) => setEvery(Number(e.target.value))}
          >
            {/* The cadences the round builder offers, in the club's words —
                all but "same day", which is not a season. */}
            {INTERVAL_OPTIONS.filter((o) => o.days > 0).map((o) => (
              <option key={o.days} value={o.days}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <button type="button" className="btn btn-primary" disabled={pending || !isIsoDate(start)} onClick={go} style={{ minHeight: 44 }}>
          {pending ? "Dating…" : `Date ${undated} ${undated === 1 ? "round" : "rounds"}`}
        </button>
      </div>
      {isIsoDate(start) && every === 7 && (
        <span className="text-muted" style={{ fontSize: 13 }}>
          Every {weekdayOf(start)}, starting {shortDate(start, locale)}.
        </span>
      )}
      {note && (
        <p role="status" style={{ margin: 0, fontSize: 13 }}>
          {note}
        </p>
      )}
      {error && (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
      </>
      )}
    </section>
  );
}
