"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FORMATS_THAT_FEED_IN_WORDS } from "@/lib/domain/handicap-feed";
import { memberHandicapSuggestion, acceptClubHandicap } from "@/app/actions/roster";
import type { MemberRecord } from "@/lib/services/handicap-record";
import type { SkipReason } from "@/lib/domain/handicap-record";
import { indexFigure, indexLabel } from "@/lib/domain/handicap-label";
import { Icon } from "./Icon";

/**
 * What this member's own cards say they should play off.
 *
 * It SUGGESTS and never applies. A club's handicaps are the club's, and a
 * number that moved on its own is one nobody can answer a question about on
 * the first tee. The committee reads the working and accepts it, or does not.
 *
 * The working is the point. A handicap offered without it is a number to take
 * on trust, and a committee will not — so this shows how many cards were
 * found, how many counted, which of the lowest were averaged, what the Rules'
 * adjustment did, and what was left out with the reason for each.
 *
 * Loaded on demand rather than for the whole roster: the record costs several
 * queries per member, and a club of two hundred would pay six hundred of them
 * to render a list nobody has asked a question about yet.
 */

/**
 * Every reason a card is left out, in words. Typed by `SkipReason`, so a seventh reason the record
 * learns is a compile error here until it has words, never its raw key printed at a secretary.
 */
const REASONS: Record<SkipReason, string> = {
  format: `played in a format that does not count for a handicap (only ${FORMATS_THAT_FEED_IN_WORDS} do)`,
  standing: "the player was disqualified, and whether that card counts is the committee's call",
  "unrated-tee": "played off a tee with no Course Rating and Slope",
  "nine-hole": "nine holes — the Rules pair two of those into one score",
  incomplete: "a hole left blank on a Stroke Play card, or more than a third of the card missing",
  "no-card": "the course card has no par or stroke index for a hole of that round",
};

export function ClubHandicapPanel({
  memberId,
  memberName,
  currentHandicap,
  currentHandicapType,
  onClose,
}: {
  memberId: string;
  memberName: string;
  currentHandicap: number;
  /** "9" where the figure on Members is a nine-hole index: said beside an 18-hole suggestion. */
  currentHandicapType: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [record, setRecord] = useState<MemberRecord | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [pending, startTransition] = useTransition();

  // Loaded when the panel appears, because the parent only mounts it once
  // somebody has asked. Doing it for every row on page load would be several
  // queries per member to answer a question nobody put.
  useEffect(() => {
    setError("");
    startTransition(async () => {
      const res = await memberHandicapSuggestion(memberId);
      if (!res.ok || !res.record) {
        setError(res.error ?? "Couldn't read that member's record.");
        return;
      }
      setRecord(res.record);
    });
    // Once, for this member. The panel is remounted when another is opened.
  }, [memberId]);

  const accept = () => {
    setError("");
    startTransition(async () => {
      const res = await acceptClubHandicap(memberId);
      if (!res.ok) {
        setError(res.error ?? "Couldn't apply that handicap.");
        return;
      }
      setNote(`${memberName} now plays off ${typeof res.handicap === "number" ? indexFigure(res.handicap) : res.handicap}. Rounds already played are unchanged.`);
      setRecord(null);
      router.refresh();
    });
  };

  // In the order the words are written, each read by its own key: no raw key can reach the screen.
  const skipped = record
    ? (Object.keys(REASONS) as SkipReason[]).filter((reason) => record.skipped[reason] > 0).map((reason) => [reason, record.skipped[reason]] as const)
    : [];

  return (
    <div className="card elev-sm" style={{ gap: 8, marginTop: 8 }}>
      <span className="card-title" style={{ fontSize: 14 }}>
        {memberName} — what their cards say
      </span>

      {pending && !record && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          Reading their approved cards…
        </p>
      )}

      {record && (
        <>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            {record.cardsFound === 0
              ? "No approved cards yet. A card counts once the committee has accepted it."
              : `${record.cardsFound} approved ${record.cardsFound === 1 ? "card" : "cards"}, of which ` +
                `${record.differentials.length} could be scored for handicap.`}
          </p>

          {skipped.length > 0 && (
            // Named, not merely subtracted. A member who played six rounds and
            // sees "from 3" will otherwise assume the app lost three of them.
            <ul className="text-muted" style={{ fontSize: 13, margin: 0, paddingLeft: 18, lineHeight: 1.6 }}>
              {skipped.map(([reason, n]) => (
                <li key={reason}>
                  {n} {n === 1 ? "round" : "rounds"} not counted — {REASONS[reason]}
                </li>
              ))}
            </ul>
          )}

          {record.suggestion ? (
            <>
              <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                <span className="text-muted" style={{ fontSize: 13 }}>
                  Plays off <b>{indexLabel({ handicap: currentHandicap, handicapType: currentHandicapType })}</b> today
                </span>
                <span style={{ fontFamily: "var(--font-heading)", fontSize: 22, color: "var(--color-accent-200)" }}>
                  {indexFigure(record.suggestion.handicap)}
                </span>
                <span className="text-muted" style={{ fontSize: 13 }}>
                  from the lowest {record.suggestion.lowestCounted} of {record.suggestion.scoresUsed}
                  {record.suggestion.adjustment !== 0 && `, ${record.suggestion.adjustment} adjustment`}
                </span>
              </div>

              {/* The one thing this number is not, said where the number is. */}
              <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
                A club handicap from this club&rsquo;s own cards — not a WHS Handicap Index, which only a
                national association can issue. It carries no Playing Conditions adjustment, because that
                is worked out from every card played that day across every club.
              </p>

              {record.maySuggest ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ alignSelf: "flex-start" }}
                  disabled={pending}
                  onClick={accept}
                >
                  <Icon name="check" /> Set {memberName} to {indexFigure(record.suggestion.handicap)}
                </button>
              ) : (
                // Shown, never offered. The association is the authority and the
                // action refuses this too — hiding a button stops nobody.
                <p style={{ fontSize: 13, margin: 0, color: "var(--color-accent-200)", lineHeight: 1.6 }}>
                  <Icon name="lock-simple" /> Their handicap comes from their association, so
                  TourneyHQ won&rsquo;t replace it. The record is here to read.
                </p>
              )}
            </>
          ) : (
            record.cardsFound > 0 && (
              <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
                Not enough yet — the Rules issue no handicap below three scored rounds.
              </p>
            )
          )}
        </>
      )}

      {note && (
        <p style={{ fontSize: 13, margin: 0, color: "var(--color-accent-2-200)" }}>
          <Icon name="check-circle" /> {note}
        </p>
      )}
      {error && (
        <p className="form-error">
          <Icon name="warning-circle" /> {error}
        </p>
      )}

      <button
        type="button"
        className="btn btn-ghost"
        style={{ alignSelf: "flex-start", fontSize: 13 }}
        onClick={onClose}
      >
        Close
      </button>
    </div>
  );
}
