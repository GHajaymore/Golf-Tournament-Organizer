"use client";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import { createSeries, updateSeries, deleteSeries, setEventSeries } from "@/app/actions/series";
import { describeTable, seasonTotalShown, type SeriesStanding } from "@/lib/domain/series";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { RefusalLine } from "./RefusalLine";
import { useAction } from "./useAction";
import { useKeepingPreview } from "@/lib/use-keeping-preview";

export interface SeriesSummary {
  id: string;
  name: string;
  description: string;
  pointsTable: number[];
  bestOf: number;
  minEvents: number;
  status: string;
  eventCount: number;
}

export interface SeriesEventRow {
  id: string;
  name: string;
  dates: string;
  counted: boolean;
}

/**
 * A season, its settings, and the order of merit it produces.
 *
 * The table is the point of the screen and comes first. Everything that
 * configures it sits behind a disclosure — a club sets the points scheme once
 * and then looks at the standings every week.
 */
export function SeriesClient({
  seasons,
  activeId,
  events,
  standings,
  unlinked,
  unplaced = 0,
  currentEventId,
  currentEventSeriesId,
  canEdit,
}: {
  seasons: SeriesSummary[];
  activeId: string | null;
  events: SeriesEventRow[];
  standings: SeriesStanding[];
  /** Entries with no roster link, which cannot be tracked across a season. */
  unlinked: number;
  /** Entries that hold no finishing place: a missed cut, a withdrawal, no card returned. */
  unplaced?: number;
  currentEventId: string;
  currentEventSeriesId: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();

  const keep = useKeepingPreview();
  const { pending, run, refusedAt } = useAction();
  const [newName, setNewName] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const active = seasons.find((s) => s.id === activeId) ?? null;
  const [startingAnother, setStartingAnother] = useState(false);
  /**
   * THE BOXES BELOW ARE ONE SEASON'S, and the page gives this component a new
   * `key` whenever the season on screen changes — so this is read afresh for
   * each. Without that it was read ONCE: a club that started its first season
   * opened "Scoring & rules" on an empty points box, and a club with two saw
   * the first season's rules under the second and saved them onto it.
   */
  const [draft, setDraft] = useState({
    name: active ? active.name : "",
    pointsTable: active ? active.pointsTable.join(", ") : "",
    bestOf: active ? String(active.bestOf) : "0",
    minEvents: active ? String(active.minEvents) : "0",
  });

  const counted = events.filter((e) => e.counted).length;
  /** The season the open tournament is in, when it is not the one on screen. */
  const elsewhere = currentEventSeriesId && currentEventSeriesId !== activeId ? (seasons.find((s) => s.id === currentEventSeriesId) ?? null) : null;

  /** Start a season and go to it. The name is kept if the club is refused. */
  const start = () => {
    let made = "";
    run(
      async () => {
        const res = await createSeries(newName);
        made = res.seriesId ?? "";
        return res;
      },
      () => {
        setNewName("");
        setStartingAnother(false);
        if (made) router.push(keep(`/series?id=${made}`));
      },
      "start",
    );
  };
  const nameAndStart = (label: string) => (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
      <div className="field" style={{ flex: 1, minWidth: 200 }}>
        <label htmlFor="season-new-name">{label}</label>
        <input
          id="season-new-name"
          className="input"
          value={newName}
          placeholder="e.g. Winter League 2026"
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && newName.trim() && !pending) start();
          }}
        />
      </div>
      <button type="button" className="btn btn-primary" disabled={pending || !newName.trim()} onClick={start}>
        <Icon name="plus" /> Start a season
      </button>
      <RefusalLine words={refusedAt("start")} style={{ flexBasis: "100%" }} />
    </div>
  );

  if (seasons.length === 0) {
    return (
      <div className="card elev-sm" style={{ gap: 10 }}>
        <span className="card-title" style={{ fontSize: 15 }}>No seasons yet</span>
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          A season totals results across several tournaments into one order of merit — a winter
          league, a summer series, a club championship run over a season. Each round keeps its own
          leaderboard; the season adds them up on finishing position, so rounds played in different
          formats still combine.
        </p>
        {canEdit && nameAndStart("Season name")}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card elev-sm" style={{ gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {seasons.length > 1 ? (
            <select
              className="input"
              aria-label="Season"
              style={{ maxWidth: 280 }}
              value={activeId ?? ""}
              onChange={(e) => router.push(keep(`/series?id=${e.target.value}`))}
            >
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.status === "complete" ? " (finished)" : ""}
                </option>
              ))}
            </select>
          ) : (
            <span className="card-title" style={{ fontSize: 15 }}>{active?.name}</span>
          )}
          {active?.status === "complete" && <span className="tag tag-neutral">Finished</span>}
          <span className="text-muted" style={{ fontSize: 13, marginLeft: "auto" }}>
            {counted} of {events.length} {events.length === 1 ? "round" : "rounds"} counted
          </span>
        </div>

        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {describeTable(active?.pointsTable ?? [])}
          {active && active.bestOf > 0 && ` · best ${active.bestOf} rounds count`}
          {active && active.minEvents > 0 && ` · ${active.minEvents} rounds to qualify`}
        </p>

        {/* Only finished tournaments count. A round in progress has a
            leaderboard that moves with every card, and letting it shift the
            order of merit would show a season position that reverses itself. */}
        {events.some((e) => !e.counted) && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            {events.filter((e) => !e.counted).map((e) => e.name).join(", ")} —{" "}
            {events.filter((e) => !e.counted).length === 1 ? "not finished yet, so it doesn't" : "not finished yet, so they don't"}{" "}
            count. Mark a tournament completed to bring it into the season.
          </p>
        )}

        {/* Said apart from the sentence below it. They were one number under
            the roster's name until a real championship was drawn here: twelve
            members who missed the cut read as twelve entries the roster had
            lost. Nothing is wrong with these, and nothing is to be put right. */}
        {unplaced > 0 && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            {unplaced} {unplaced === 1 ? "entry holds" : "entries hold"} no finishing place — a
            missed cut, a withdrawal or a card not returned — so{" "}
            {unplaced === 1 ? "it scores" : "they score"} nothing for that tournament.
          </p>
        )}

        {unlinked > 0 && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            {unlinked} {unlinked === 1 ? "entry has" : "entries have"} no roster record, so{" "}
            {unlinked === 1 ? "it isn't" : "they aren't"} tracked across the season — there is
            nothing to match {unlinked === 1 ? "it" : "them"} to next round.
          </p>
        )}

        {canEdit && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: "2px 10px", fontSize: 13 }}
              onClick={() => setShowSettings((o) => !o)}
            >
              {showSettings ? "Done" : "Scoring & rules"}
            </button>
            {currentEventId && (
              <button
                type="button"
                className="btn btn-secondary"
                style={{ padding: "2px 10px", fontSize: 13 }}
                disabled={pending}
                onClick={() =>
                  run(
                    () =>
                      setEventSeries(
                        currentEventId,
                        currentEventSeriesId === activeId ? null : activeId,
                      ),
                    undefined,
                    "event",
                  )
                }
              >
                {/* A tournament is in ONE season. Adding it here while it is in
                    another takes it out of that one, so the button says so
                    rather than letting a second season quietly empty the first. */}
                {currentEventSeriesId === activeId
                  ? "Remove this tournament from the season"
                  : elsewhere
                    ? "Move this tournament to this season"
                    : "Add this tournament to the season"}
              </button>
            )}
            {/* A CLUB HAS MORE THAN ONE SEASON IN ITS LIFE. Until 2026-10-13
                "Start a season" was drawn only while the club had none, so a
                club that finished its winter league could start the summer one
                only by deleting the winter's. The list above was already
                written for several; nothing could make the second. */}
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: "2px 10px", fontSize: 13 }}
              aria-expanded={startingAnother}
              onClick={() => setStartingAnother((o) => !o)}
            >
              {startingAnother ? "Not now" : "Start another season"}
            </button>
            <RefusalLine words={refusedAt("event")} style={{ flexBasis: "100%" }} />
          </div>
        )}

        {/* WHERE it is now is a sentence, not part of the button: a season's
            name is as long as the club made it, and a button that carried one
            ran off the side of a phone the first time it was drawn. */}
        {canEdit && elsewhere && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            The tournament you have open is in {elsewhere.name}. A tournament counts towards one
            season, so moving it here takes it out of that one.
          </p>
        )}

        {startingAnother && canEdit && nameAndStart("The new season’s name")}

        {showSettings && canEdit && active && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              padding: 12,
              borderRadius: 10,
              border: "1px solid var(--color-divider)",
              background: "var(--color-bg)",
            }}
          >
            <div className="field">
              <label htmlFor="season-name">Season name</label>
              <input
                id="season-name"
                className="input"
                style={{ maxWidth: 360 }}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <div className="field" style={{ flex: 1, minWidth: 220 }}>
                <label htmlFor="season-points">Points for each position</label>
                <input
                  id="season-points"
                  className="input"
                  value={draft.pointsTable}
                  placeholder="100, 80, 65, 55…"
                  onChange={(e) => setDraft({ ...draft, pointsTable: e.target.value })}
                />
              </div>
              <div className="field" style={{ width: 110 }}>
                <label htmlFor="season-best-of">Best of</label>
                <input
                  id="season-best-of"
                  className="input"
                  inputMode="numeric"
                  value={draft.bestOf}
                  onChange={(e) => setDraft({ ...draft, bestOf: e.target.value })}
                />
              </div>
              <div className="field" style={{ width: 130 }}>
                <label htmlFor="season-min-rounds">Rounds to qualify</label>
                <input
                  id="season-min-rounds"
                  className="input"
                  inputMode="numeric"
                  value={draft.minEvents}
                  onChange={(e) => setDraft({ ...draft, minEvents: e.target.value })}
                />
              </div>
            </div>
            <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
              Players tied for a position share what those places are worth between them.
              Best-of 0 counts every round. Qualify 0 ranks everyone — set it so somebody who
              played once and won doesn&apos;t top the table.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pending}
                onClick={() =>
                  run(
                    () =>
                      updateSeries(active.id, {
                        name: draft.name,
                        pointsTable: draft.pointsTable,
                        bestOf: figureOr(readWhole(draft.bestOf), 0),
                        minEvents: figureOr(readWhole(draft.minEvents), 0),
                      }),
                    undefined,
                    "rules",
                  )
                }
              >
                Save rules
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={pending}
                onClick={() =>
                  run(
                    () =>
                      updateSeries(active.id, {
                        status: active.status === "complete" ? "active" : "complete",
                      }),
                    undefined,
                    "rules",
                  )
                }
              >
                {active.status === "complete" ? "Reopen season" : "Mark season finished"}
              </button>
              {/* A whole season, on one press of a plain secondary button
                  sitting beside "Mark season finished" — the two things an
                  organizer reaches for at the same moment, one of which is
                  routine and the other of which cannot be undone. */}
              <ConfirmButton
                className="btn btn-secondary"
                icon="trash"
                label="Delete season"
                title="Delete season"
                confirmLabel="Delete the season"
                keepLabel="Keep it"
                note="Rounds played in this season keep their results."
                disabled={pending}
                onConfirm={() => run(() => deleteSeries(active.id), undefined, "rules")}
              />
            </div>
            <RefusalLine words={refusedAt("rules")} />
          </div>
        )}

      </div>

      <div className="card elev-sm">
        {standings.length === 0 ? (
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            No finished rounds yet. The table fills in as tournaments in this season are completed.
          </p>
        ) : (
          <div className="table-scroll">
            <table className="table" style={{ fontSize: 13 }}>
              <thead>
                <tr>
                  <th style={{ width: 40 }}>#</th>
                  <th>Player</th>
                  <th style={{ textAlign: "right" }}>Played</th>
                  <th style={{ textAlign: "right" }}>Points</th>
                  <th style={{ width: 40 }} />
                </tr>
              </thead>
              <tbody>
                {standings.map((s) => (
                  // The key belongs on the fragment, not the rows inside it —
                  // the fragment is what's in the array. Without it React
                  // matches standings by position, so a table that reorders
                  // when a round finishes would leave the expanded detail
                  // attached to whoever now sits in that row.
                  <Fragment key={s.memberId}>
                    <tr>
                      <td style={{ fontVariantNumeric: "tabular-nums" }}>
                        {/* AN EM-DASH IS NOT AN ANSWER, and its `title` was
                            the only one. A season table is read on a phone,
                            where there is no hover — so a member who is not
                            ranked saw a dash and had no way to find out why.
                            The rule is `minEvents`, it is a real club setting,
                            and "why am I not on the table?" is the question
                            this column gets asked. */}
                        {s.position ?? (
                          <span
                            className="text-muted"
                            role="img"
                            aria-label={
                              active && active.minEvents > 0
                                ? `Not ranked — fewer than ${active.minEvents} rounds played`
                                : "Not ranked yet"
                            }
                          >
                            —
                          </span>
                        )}
                      </td>
                      <td style={{ fontWeight: 500 }}>{s.name}</td>
                      <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{s.played}</td>
                      <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
                        {Number.isInteger(seasonTotalShown(s.total)) ? seasonTotalShown(s.total) : seasonTotalShown(s.total).toFixed(1)}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="btn btn-icon"
                          title="Show every round"
                          onClick={() => setExpanded(expanded === s.memberId ? null : s.memberId)}
                        >
                          <Icon name={expanded === s.memberId ? "caret-up" : "caret-down"} />
                        </button>
                      </td>
                    </tr>
                    {expanded === s.memberId && (
                      <tr>
                        <td colSpan={5} style={{ paddingTop: 0 }}>
                          {/* Dropped rounds are shown rather than hidden: an
                              organizer fielding a query needs to see what was
                              left out and why. */}
                          <div style={{ display: "grid", gap: 4, fontSize: 13 }}>
                            {s.entries.map((e) => (
                              <div
                                key={e.eventId}
                                style={{
                                  display: "flex",
                                  gap: 8,
                                  opacity: e.counted ? 1 : 0.5,
                                }}
                              >
                                <span style={{ flex: 1 }}>{e.eventName}</span>
                                <span className="text-muted">{ordinalOf(e.rank)}</span>
                                <span style={{ fontVariantNumeric: "tabular-nums", minWidth: 44, textAlign: "right" }}>
                                  {Number.isInteger(e.points) ? e.points : e.points.toFixed(1)}
                                </span>
                                <span className="text-muted" style={{ minWidth: 60 }}>
                                  {e.counted ? "" : "dropped"}
                                </span>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
            {/* SAID UNDER THE TABLE, not only in a tooltip on the dash.
                The rule is already stated once at the top of this screen, as
                "· N rounds to qualify" — but that is beside the season's NAME,
                and the question is asked of a row halfway down. Shown only
                while somebody is actually unranked, so it is an answer rather
                than a standing caveat. */}
            {active && active.minEvents > 0 && standings.some((s) => s.position == null) && (
              <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.5 }}>
                A dash means not ranked yet — this season counts members with at least{" "}
                {active.minEvents} round{active.minEvents === 1 ? "" : "s"} played.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ordinalOf(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0]);
}
