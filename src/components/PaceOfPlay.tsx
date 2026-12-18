"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  clubMinuteAsWallClock,
  DEFAULT_PACE_MINUTES,
  hoursAndMinutes,
  OUT_OF_POSITION,
  paceOfPlay,
  playedOnClubToday,
  type PaceRow,
} from "@/lib/domain/pace";
import { clubWallClock } from "@/lib/domain/club-clock";
import type { PaceRound } from "@/lib/services/pace";
import { Icon } from "./Icon";
import { formatClock } from "@/lib/domain/locale";

/**
 * PACE OF PLAY on the committee's dashboard, for a round being played today.
 *
 * Everything is worked out HERE, against the CLUB's wall clock
 * (`round.zone`, from `Organization.timeZone`) and never the device's: the
 * person reading may be anywhere, and "8:10 AM" is 8:10 at the club — see
 * `domain/pace.ts`. Rendered only after mount: the server's instant is not
 * the browser's, and a relative time drawn on the server would not match
 * (`docs/claude/hydration-418.md`).
 *
 * The figures move every half minute on their own; the cards behind them are
 * re-read every two minutes. It never interrupts anybody — this is a panel a
 * committee member glances at, not an alarm.
 */
export const clock = (minute: number | null, locale: string) =>
  minute === null ? "" : formatClock(clubMinuteAsWallClock(minute), locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });

/** True when the viewer's own wall clock reads something other than the club's, so the "Due in" column says whose time it is. */
function deviceDiffersFromClub(zone: string, now: Date): boolean {
  if (!zone) return false;
  const club = clubWallClock(zone, now);
  return club.minutes !== now.getHours() * 60 + now.getMinutes() || club.day !== clubWallClock("", now).day;
}

function statusText(r: PaceRow): string {
  switch (r.state) {
    case "not-started":
      return `Off at ${r.time}`;
    case "finished":
      return "Finished";
    case "no-scores":
      return "No scores yet";
    case "overdue":
      return r.thru ? `Cards stop at ${r.thru} — chase them` : "No cards in — chase them";
    case "on-pace":
      return "On pace";
    case "behind":
    case "out-of-position":
      return `${r.behind} min behind`;
    default:
      return "";
  }
}

export function PaceOfPlay({ rounds }: { rounds: PaceRound[] }) {
  const router = useRouter();
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const tick = setInterval(() => setNow(new Date()), 30_000);
    const reread = setInterval(() => router.refresh(), 120_000);
    return () => {
      clearInterval(tick);
      clearInterval(reread);
    };
  }, [router]);

  if (!now) return null;
  const today = rounds.filter((r) => playedOnClubToday(r.playedOn, r.zone, now));
  if (today.length === 0) return null;

  return (
    <>
      {today.map((round) => {
        const rows = paceOfPlay({ ...round, now });
        const clubTime = deviceDiffersFromClub(round.zone, now);
        const late = rows.filter((r) => r.state === "out-of-position");
        const overdue = rows.filter((r) => r.state === "overdue");
        const allowed = round.paceMinutes || DEFAULT_PACE_MINUTES;
        const started = rows.some((r) => r.state !== "not-started");
        return (
          <section key={round.stageId} className="card elev-sm" style={{ marginBottom: 20, gap: 10 }} aria-labelledby={`pace-${round.stageId}`}>
            <div>
              <h2 id={`pace-${round.stageId}`} className="card-title" style={{ fontSize: 16, margin: 0 }}>
                <Icon name="clock" /> Pace of play{round.label ? ` — ${round.label}` : ""}
              </h2>
              <p className="text-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                {hoursAndMinutes(allowed)} allowed for a four-ball
                {round.holes === 9 ? ` (${hoursAndMinutes(allowed / 2)} for these nine)` : ""}. Measured from each
                group&rsquo;s tee time and the holes on its cards — a group that isn&rsquo;t entering scores
                can&rsquo;t be measured.
              </p>
            </div>
            {started && (
              <p role="status" style={{ margin: 0, fontSize: 14, fontWeight: 600, color: late.length ? "var(--color-danger)" : undefined }}>
                {late.length > 0
                  ? `${late.length} ${late.length === 1 ? "group is" : "groups are"} ${OUT_OF_POSITION}+ minutes behind: ${late.map((r) => r.name).join(", ")}.`
                  : overdue.length === 0
                    ? "Every group is within the time allowed."
                    : "Nobody on the course is behind."}
                {overdue.length > 0 &&
                  ` ${overdue.length} ${overdue.length === 1 ? "card is" : "cards are"} well overdue and short of holes: ${overdue.map((r) => r.name).join(", ")}.`}
              </p>
            )}
            <div style={{ overflowX: "auto" }}>
              <table className="table" style={{ fontSize: 13 }}>
                <thead>
                  <tr>
                    <th scope="col">Group</th>
                    <th scope="col">Off</th>
                    <th scope="col">Thru</th>
                    <th scope="col">Due in{clubTime ? " (club time)" : ""}</th>
                    <th scope="col">Pace</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.name}>
                      <th scope="row" style={{ fontWeight: 600 }}>{r.name}</th>
                      <td style={{ fontVariantNumeric: "tabular-nums" }}>{r.time}</td>
                      <td style={{ fontVariantNumeric: "tabular-nums" }}>{r.thru || "–"}</td>
                      <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{clock(r.dueMinute, round.locale)}</td>
                      <td
                        style={{
                          fontWeight: r.state === "out-of-position" ? 700 : undefined,
                          color:
                            r.state === "out-of-position"
                              ? "var(--color-danger)"
                              : r.state === "on-pace" || r.state === "finished"
                                ? "var(--color-accent-2-200)"
                                : undefined,
                        }}
                      >
                        {r.state === "out-of-position" && <Icon name="warning" />} {statusText(r)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </>
  );
}
