"use client";
import { useState, useTransition } from "react";
import { setAttendance } from "@/app/actions/attendance";
import { AvailabilityCalendar } from "@/components/AvailabilityCalendar";
import type { AvailabilityRound, AvailabilityView, CaptainFlight } from "@/lib/services/availability";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";

export type { AvailabilityRound, CaptainFlight } from "@/lib/services/availability";

/**
 * The weekly question, asked where a player already looks.
 *
 * One row per round: In / Out, the day it is played, the deadline, and — the
 * honest part — whether the current answer is theirs or just the league's
 * default. "In (by default)" and "In" are different promises, and a tee sheet
 * built on the difference deserves to show it.
 *
 * Grouped rather than listed. A twelve-week league is twelve identical rows,
 * and the one that matters is the next one; a flat list makes the reader find
 * it every time. Next round is separated and emphasised, the rest sit under
 * "Future rounds", and rounds already played collapse out of the way without
 * being thrown away — what you answered is a record, not clutter to delete.
 *
 * Dates arrive pre-formatted from the server. A round is a calendar day, and a
 * browser asked to format one is a browser that will occasionally disagree
 * about which day it is.
 *
 * The captain's section is read-only on purpose. Seeing your flight's list is
 * an appointment; changing someone's answer stays between the player and the
 * committee, so the row shows who is in without offering a way to flip anyone
 * else.
 */
export function RoundAvailability({
  playerId,
  next,
  future,
  past,
  captainOf = [],
  today,
  asksPlayer = true,
  compact = false,
}: {
  /**
   * The player's Today (Ajay, 2026-10-05). The next round's In / Out stays in
   * view and everything else — the calendar, the list, earlier rounds — folds
   * under "See all rounds". The how-it-works sentence is said once, then sits
   * behind an ⓘ. On a phone the full card was over a screen of Today, for a
   * question most visits answer about one round. Off everywhere else.
   */
  compact?: boolean;
  /** The signed-in player's entry in this tournament. */
  playerId: string;
  next: AvailabilityView["next"];
  future: AvailabilityRound[];
  past: AvailabilityRound[];
  /** Flights this player captains, across the season. */
  captainOf?: CaptainFlight[];
  /** Today as yyyy-mm-dd, from the server. The browser's idea of today is the
   *  device's, and a phone an hour ahead would light the wrong square. */
  today: string;
  /**
   * Whether this player ANSWERS, or is only being told the answer.
   *
   * False under `captains`, where the captain sends the pairs to the club and
   * the club records them. The card is then a read of the list rather than a
   * question — a player who could flip their own row would leave the club
   * holding two answers with no way to tell which was meant, which is exactly
   * what `setAttendance` refuses at the endpoint.
   *
   * Until the club could record a list at all, `availabilityFor` returned the
   * empty view here and the card did not render. So the one person the answer
   * was about was the only one who could not see it.
   */
  asksPlayer?: boolean;
}) {
  const all = [...(next ? [next] : []), ...future, ...past];
  const [byStage, setByStage] = useState<Record<string, "in" | "out">>(() =>
    Object.fromEntries(all.map((r) => [r.stageId, r.status])),
  );
  const [explicitByStage, setExplicitByStage] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(all.map((r) => [r.stageId, r.explicit])),
  );
  const [error, setError] = useState("");
  const [view, setView] = useState<"calendar" | "list">("calendar");
  const [pending, startTransition] = useTransition();

  const answer = (stageId: string, status: "in" | "out") => {
    setError("");
    const before = byStage[stageId];
    const beforeExplicit = explicitByStage[stageId];
    setByStage((m) => ({ ...m, [stageId]: status }));
    setExplicitByStage((m) => ({ ...m, [stageId]: true }));
    startTransition(async () => {
      const res = await setAttendance(stageId, playerId, status);
      if (!res.ok) {
        setByStage((m) => ({ ...m, [stageId]: before }));
        setExplicitByStage((m) => ({ ...m, [stageId]: beforeExplicit }));
        setError(res.error ?? "Couldn't save that.");
      }
    });
  };

  if (all.length === 0 && captainOf.length === 0) return null;

  /**
   * Calendar or list.
   *
   * The calendar is the default wherever the rounds carry dates, because "am I
   * around for any of this" is a question about days and a list makes the
   * reader rebuild the month in their head. A season with no dates has no
   * calendar to draw, so the toggle isn't offered — and the list stays, in
   * full, for the player who wants the deadlines spelled out.
   */
  const dated = all.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.playedOn));
  const canCalendar = dated.length > 0;

  const row = (r: AvailabilityRound, emphasis: boolean) => (
    <Round
      key={r.stageId}
      round={r}
      emphasis={emphasis}
      status={byStage[r.stageId]}
      explicit={explicitByStage[r.stageId]}
      pending={pending}
      onAnswer={answer}
      asksPlayer={asksPlayer}
    />
  );

  const explanation = asksPlayer ? (
    <>
      Say whether you&rsquo;re playing, round by round. You can change your answer until each
      round&rsquo;s sign-up deadline; after that the organizer makes changes.
    </>
  ) : (
    /* Named, so the player knows who to ring. "Ask the organizer"
       would send them past the person who actually decided. */
    <>
      Your captain sends the side to the club and the club records it, so there is nothing to
      answer here &mdash; this is what they have you down for. To change a week, ask your
      captain.
    </>
  );

  const viewToggle = canCalendar && (
    // Calendar or list: the view only, so live in an archived tournament (`archive-read-only.ts`).
    <div className="seg" data-reads="" style={{ flexShrink: 0 }}>
      <label className="seg-opt">
        <input
          type="radio"
          name="avail-view"
          checked={view === "calendar"}
          onChange={() => setView("calendar")}
        />
        <Icon name="calendar-blank" /> Calendar
      </label>
      <label className="seg-opt">
        <input
          type="radio"
          name="avail-view"
          checked={view === "list"}
          onChange={() => setView("list")}
        />
        <Icon name="list" /> List
      </label>
    </div>
  );

  /* WHY THERE IS NO CALENDAR, when there is none. A season whose rounds
     have no dates can only be a list, and a player who liked the calendar
     elsewhere reads its absence as the app going back to the old way (the
     club's Thursday league, 2026-09-19). Saying so names who can change it. */
  const undatedNote = !canCalendar && all.length > 1 && (
    <p className="text-muted" style={{ fontSize: compact ? 14 : 12, margin: 0, lineHeight: 1.5 }}>
      <Icon name="calendar-blank" /> These rounds don&rsquo;t have dates yet, so they&rsquo;re listed in
      order. Once your organizer dates them, they appear on a calendar here.
    </p>
  );

  /* The season beyond the next round: the calendar, or the list. */
  const seasonViews = (
    <>
      {canCalendar && view === "calendar" && (
        <AvailabilityCalendar
          rounds={all.map((r) => ({
            stageId: r.stageId,
            label: r.label,
            status: byStage[r.stageId] ?? r.status,
            explicit: explicitByStage[r.stageId] ?? r.explicit,
            // Every square is untappable where the captain decides. The
            // calendar's `locked` already means exactly "you cannot change
            // this one" — it drops the "Tap to mark" hint and the click
            // handler with it — so this reuses that rather than adding a
            // second way for a square to be inert.
            locked: r.locked || !asksPlayer,
            playedOn: r.playedOn,
          }))}
          today={today}
          pending={pending}
          onAnswer={answer}
        />
      )}

      {(!canCalendar || view === "list") && future.length > 0 && (
        <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <span className="card-kicker">
            Future rounds <span style={{ color: "var(--color-text-muted)" }}>({future.length})</span>
          </span>
          {future.map((r) => row(r, false))}
        </section>
      )}

      {/* Collapsed, not dropped. A player who wants to check what they said
          about a week that has been and gone can still open it. */}
      {(!canCalendar || view === "list") && past.length > 0 && (
        <details>
          <summary
            className="card-kicker touch-target"
            style={{ cursor: "pointer", display: "flex", alignItems: "center" }}
          >
            Earlier rounds ({past.length})
          </summary>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 10 }}>
            {past.map((r) => row(r, false))}
          </div>
        </details>
      )}
    </>
  );

  if (compact) {
    return (
      <div className="card elev-sm" role="region" aria-label="Your availability" style={{ gap: 12 }}>
        {next ? (
          <NextRound
            round={next}
            status={byStage[next.stageId]}
            explicit={explicitByStage[next.stageId]}
            pending={pending}
            onAnswer={answer}
            asksPlayer={asksPlayer}
            explanation={explanation}
          />
        ) : (
          <span className="card-title" style={{ fontSize: 16 }}>
            {asksPlayer ? "Your availability" : "Whether you're playing"}
          </span>
        )}

        {(future.length > 0 || past.length > 0) && (
          <details>
            <summary
              className="touch-target"
              style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 14, fontWeight: 600, color: "var(--color-accent-200)" }}
            >
              <Icon name="calendar-blank" /> {next ? "Your other rounds" : "Your rounds"} ({future.length + past.length})
            </summary>
            <div style={{ display: "flex", flexDirection: "column", gap: 14, marginTop: 10 }}>
              {viewToggle}
              {undatedNote}
              {seasonViews}
            </div>
          </details>
        )}

        {error && (
          <p className="form-error">
            <Icon name="warning-circle" /> {error}
          </p>
        )}

        {captainOf.map((f) => (
          <CaptainTable key={f.flightName} f={f} />
        ))}
      </div>
    );
  }

  return (
    <div className="card elev-sm" style={{ gap: 14 }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div style={{ minWidth: 0 }}>
          <span className="card-title" style={{ fontSize: 15 }}>
            {asksPlayer ? "Your availability" : "Whether you're playing"}
          </span>
          <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.5 }}>
            {explanation}
          </p>
        </div>
        {viewToggle}
      </div>

      {undatedNote}

      {/* The next round sits above both views, always.
          It is what most players opened the app to answer, it is the only one
          with a deadline worth printing in words, and a month grid answers
          "am I around in June" without answering "what about Tuesday". The
          toggle below switches the REST of the season between a calendar and
          a list. */}
      {next && (
        <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="card-kicker">Next round</span>
          {row(next, true)}
        </section>
      )}

      {seasonViews}

      {error && (
        <p className="form-error">
          <Icon name="warning-circle" /> {error}
        </p>
      )}

      {captainOf.map((f) => (
        <CaptainTable key={f.flightName} f={f} />
      ))}
    </div>
  );
}

function CaptainTable({ f }: { f: CaptainFlight }) {
  return (
        <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 10 }}>
          <span className="card-kicker">
            {f.flightName} (you&rsquo;re {f.deputy ? "vice-captain" : "captain"})
          </span>
          <MoreInfo short="Who your side has, week by week." style={{ margin: "4px 0 8px" }}>
            To change somebody&rsquo;s answer, ask the organizer &mdash; captains don&rsquo;t set other
            players&rsquo; availability.
          </MoreInfo>
          {/* A table, because this is a grid of two variables — who, and which
              week — and any other shape makes the reader hold one of them in
              their head. It scrolls sideways rather than squeezing the names. */}
          <div style={{ overflowX: "auto" }}>
            <table className="table" style={{ fontSize: 13, minWidth: 260 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left" }}>Player</th>
                  {f.rounds.map((r) => (
                    <th key={r.stageId} style={{ textAlign: "center", whiteSpace: "nowrap" }}>{r.label}</th>
                  ))}
                  <th style={{ textAlign: "center", whiteSpace: "nowrap" }}>In</th>
                </tr>
              </thead>
              <tbody>
                {f.rows.map((r) => (
                  <tr key={r.playerId}>
                    <td style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 160 }}>
                      {r.name}
                    </td>
                    {r.cells.map((c) => (
                      <td key={c.stageId} style={{ textAlign: "center" }}>
                        <Icon name={c.status === "in" ? "ph ph-check-circle" : "ph ph-x-circle"}
                          style={{ color: c.status === "in" ? "var(--color-accent-2-200)" : "var(--color-neutral-500)" }}
                          // The distinction the whole feature turns on: "in"
                          // and "in because nobody said otherwise" are
                          // different promises, and a captain counting heads
                          // deserves to know which one they are looking at.
                          title={`${c.status === "in" ? "In" : "Out"}${c.explicit ? "" : " (by default)"}`}
                          aria-label={`${c.status === "in" ? "In" : "Out"}${c.explicit ? "" : " by default"}`}
                        />
                        {/* 10.5, not 9.5. Nothing in this app should be set
                            below ten: it is read on a phone, outdoors, by
                            people who mostly do not have young eyes. */}
                        {!c.explicit && (
                          <span className="text-muted" style={{ fontSize: 13, display: "block", lineHeight: 1 }}>
                            default
                          </span>
                        )}
                      </td>
                    ))}
                    <td style={{ textAlign: "center", fontVariantNumeric: "tabular-nums" }}>
                      {r.cells.filter((c) => c.status === "in").length}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td style={{ fontWeight: 500 }}>Available</td>
                  {f.rounds.map((r, i) => {
                    const n = f.rows.filter((x) => x.cells[i]?.status === "in").length;
                    return (
                      <td
                        key={r.stageId}
                        style={{ textAlign: "center", fontWeight: 500, fontVariantNumeric: "tabular-nums" }}
                      >
                        {n}
                      </td>
                    );
                  })}
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
  );
}

/**
 * THE NEXT ROUND, ASKED AS A GOLFER ASKS IT (Ajay, 2026-10-06).
 *
 * It was a form: a title, an instruction, a "Next round" kicker, a tinted
 * panel, an In / Out control that read as two tabs, a "by default" chip that
 * did not say which way the default went, and two dates to reconcile ("in 3
 * days", "Answer by Thu, Oct 8"). A player wants one thing from it: am I down
 * to play on Friday, and how do I change that.
 *
 *   asked, unanswered   "Are you playing?" — the default said in words, and two
 *                       EQUAL buttons. Neither is filled: filling the default
 *                       would make an assumption look like an answer, which
 *                       is the ambiguity "by default" had. The organizer's
 *                       draw needs answers, and equal buttons ask for one.
 *   asked, answered     one line — "You're playing on Friday" — and Change.
 *   closed              the same line, locked, and who to ask.
 *   captain answers     what the captain has sent; nothing to press.
 *
 * Nothing about what is stored or when the window locks changes here: the
 * answer goes through the same `onAnswer` (setAttendance), and `locked` is the
 * server's.
 */
function NextRound({
  round: r,
  status,
  explicit,
  pending,
  onAnswer,
  asksPlayer,
  explanation,
}: {
  round: AvailabilityRound;
  status: "in" | "out";
  explicit: boolean;
  pending: boolean;
  onAnswer: (stageId: string, status: "in" | "out") => void;
  asksPlayer: boolean;
  explanation: React.ReactNode;
}) {
  const [changing, setChanging] = useState(false);
  // "on Friday", "on Tue 19 May" — but "today" and "tomorrow" stand alone; an
  // undated round is named by its number.
  const when = r.dayWords
    ? r.dayWords === "today" || r.dayWords === "tomorrow"
      ? r.dayWords
      : `on ${r.dayWords}`
    : r.label;
  const about = [r.dateLabel, r.label].filter(Boolean).join(" · ");
  // What `about` adds beneath a title that already names the round by `when`.
  // An undated round is `when` = "Round 2" AND `about` = "Round 2", and the
  // captain's line read "Your captain has you out Round 2 / Round 2" (grid
  // cell L3, 2026-10-08).
  const aboutBeyondWhen = about === when ? "" : about;
  const playing = status === "in";

  const buttons = (filled: boolean) => (
    <div style={{ display: "flex", gap: 8 }}>
      {(["in", "out"] as const).map((s) => {
        const on = filled && status === s;
        return (
          <button
            key={s}
            type="button"
            className={on ? "btn btn-primary" : "btn btn-secondary"}
            aria-pressed={filled ? status === s : undefined}
            disabled={pending}
            onClick={() => {
              onAnswer(r.stageId, s);
              setChanging(false);
            }}
            style={{ flex: 1, minHeight: 48, fontSize: 15 }}
          >
            {s === "in" ? (
              <>
                <Icon name="check" /> I&rsquo;m playing
              </>
            ) : (
              "Can't make it"
            )}
          </button>
        );
      })}
    </div>
  );

  const line = (icon: string, title: string, sub: React.ReactNode, action?: React.ReactNode) => (
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <span
        aria-hidden="true"
        style={{
          width: 32,
          height: 32,
          flex: "none",
          borderRadius: "50%",
          display: "grid",
          placeItems: "center",
          background: "color-mix(in srgb, var(--color-accent) 14%, transparent)",
          color: "var(--color-accent-200)",
        }}
      >
        <Icon name={icon} />
      </span>
      {/* Divs, not spans: the captain's line carries an ⓘ fold (a <details>),
          which is block content and does not belong inside a span. */}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 1 }}>
        <span style={{ fontSize: 15, fontWeight: 600 }}>{title}</span>
        <div className="text-muted" style={{ fontSize: 13 }}>
          {sub}
        </div>
      </div>
      {action}
    </div>
  );

  if (!asksPlayer) {
    return line(
      explicit ? (playing ? "check-circle" : "x-circle") : "clock",
      explicit
        ? playing
          ? `Your captain has you playing ${when}`
          : `Your captain has you out ${when}`
        : "Your captain hasn't sent the side in yet",
      <MoreInfo short={aboutBeyondWhen || (explicit ? "Sent in by your captain" : r.label)}>{explanation}</MoreInfo>,
    );
  }

  if (r.locked) {
    return line(
      "lock",
      `You're ${playing ? "" : "not "}playing ${when}`,
      "Answers closed — ask the organizer",
    );
  }

  if (explicit && !changing) {
    return line(
      playing ? "check-circle" : "x-circle",
      `You're ${playing ? "" : "not "}playing ${when}`,
      aboutBeyondWhen,
      <button
        type="button"
        className="btn btn-ghost touch-target"
        onClick={() => setChanging(true)}
        style={{ flex: "none", fontSize: 14 }}
      >
        Change
      </button>,
    );
  }

  return (
    <section aria-label="Are you playing?" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        {about && (
          <span className="text-muted" style={{ fontSize: 13 }}>
            {about}
          </span>
        )}
        <span style={{ fontFamily: "var(--font-heading)", fontSize: 19, fontWeight: 600 }}>Are you playing?</span>
        {!explicit && (
          <span className="text-muted" style={{ fontSize: 14 }}>
            You&rsquo;re down as {playing ? "playing" : "not playing"} until you say.
          </span>
        )}
      </div>
      {/* Unanswered: equal weight. Changing an answer: the current one shows. */}
      {buttons(explicit)}
      {r.deadlineWords && (
        <span className="text-muted" style={{ fontSize: 13 }}>
          <Icon name="clock" />{" "}
          {r.deadlineWords === "today" ? "Answer today" : `Answer by ${r.deadlineWords}`}
        </span>
      )}
    </section>
  );
}

/**
 * One round's question.
 *
 * The next round is drawn as a panel rather than a list row — an accent rule
 * down its edge and a tinted ground — because it is the only one most players
 * will answer on any given visit, and everything below it is a list they scroll
 * past.
 */
function Round({
  round: r,
  emphasis,
  status,
  explicit,
  pending,
  onAnswer,
  asksPlayer = true,
}: {
  round: AvailabilityRound;
  emphasis: boolean;
  status: "in" | "out";
  explicit: boolean;
  pending: boolean;
  onAnswer: (stageId: string, status: "in" | "out") => void;
  /** See the same prop on RoundAvailability. False = read the list, not answer. */
  asksPlayer?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        ...(emphasis
          ? {
              padding: 12,
              borderRadius: "var(--radius-md)",
              borderLeft: "3px solid var(--color-accent)",
              background: "color-mix(in srgb, var(--color-accent) 8%, transparent)",
            }
          : {}),
      }}
    >
      <div style={{ display: "flex", flexDirection: "row", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: emphasis ? 16 : 14, fontWeight: 600 }}>{r.label}</span>
        {/* The date, which the row never carried — "Round 7" tells a player
            nothing about whether they are free. */}
        {r.dateLabel && (
          <span style={{ fontSize: emphasis ? 14 : 13, color: "var(--color-text-muted)" }}>{r.dateLabel}</span>
        )}
        {r.whenLabel && (
          <span className="tag tag-accent" style={{ fontSize: 13 }}>
            {r.whenLabel}
          </span>
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        {/* A statement, not a question, where the captain decides. Disabled
            radios would say "you may answer this, but not now", which is the
            wrong reason — nobody is ever going to enable them. */}
        {asksPlayer ? (
          <div className="seg">
            <label
              className="seg-opt"
              title={r.locked ? "Answers closed" : undefined}
              style={r.locked ? { color: "var(--color-text-muted)" } : undefined}
            >
              <input
                type="radio"
                name={`avail-${r.stageId}`}
                checked={status === "in"}
                disabled={pending || r.locked}
                onChange={() => onAnswer(r.stageId, "in")}
              />
              In
            </label>
            <label
              className="seg-opt"
              title={r.locked ? "Answers closed" : undefined}
              style={r.locked ? { color: "var(--color-text-muted)" } : undefined}
            >
              <input
                type="radio"
                name={`avail-${r.stageId}`}
                checked={status === "out"}
                disabled={pending || r.locked}
                onChange={() => onAnswer(r.stageId, "out")}
              />
              Out
            </label>
          </div>
        ) : (
          <span
            className={`tag ${status === "in" ? "tag-accent" : "tag-neutral"}`}
            style={{ fontSize: 13 }}
          >
            <Icon name={status === "in" ? "check-circle" : "x-circle"} />{" "}
            {status === "in" ? "You're playing" : "Not this week"}
          </span>
        )}
        {/* "by default" belongs only to a mode with a default worth naming.
            Under captains, silence means the captain has not named you, and
            "by default" reads as a setting rather than as an absence. */}
        {asksPlayer && !explicit && (
          <span className="tag tag-neutral" style={{ fontSize: 13 }}>
            by default
          </span>
        )}
        {!asksPlayer && !explicit && (
          <span className="text-muted" style={{ fontSize: 13 }}>
            Your captain hasn&rsquo;t sent this week&rsquo;s side in yet.
          </span>
        )}
        {/* The deadline binds players. Where players are never asked there is
            no window to print, and "Sign-up closed" would be a refusal of
            something never offered. */}
        {asksPlayer && (
          <span className="text-muted" style={{ fontSize: 13 }}>
            {r.deadlineLabel}
          </span>
        )}
      </div>
    </div>
  );
}
