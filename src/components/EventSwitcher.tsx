"use client";
import { useId, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { switchEvent, createEvent, cloneEvent, deleteEvent } from "@/app/actions/tournament";
import { templateFor, DEFAULT_TEMPLATE_KEY } from "@/lib/tournament-templates";
import { startFromGroups, copiedEventId, shapeToOpenOn } from "@/lib/domain/start-from";
import { TOURNAMENT_SHAPES, type TournamentShape } from "@/lib/tournament-shape";
import { Icon } from "./Icon";
import { CopyThisEvent } from "./create/CopyThisEvent";
import { CopyDayFields } from "./CopyDayFields";
import { CopySeasonField, useCopySeason } from "./CopySeasonField";
import type { CopySeasonAsk } from "@/lib/domain/season-entry";
import { useOrgProfile } from "./OrgProfileProvider";
import { bringIntoView } from "@/lib/bring-into-view";
import { inWords } from "@/lib/press-in-words";
import { landingAfterCreate } from "@/lib/domain/after-create";
import { useKeepingPreview } from "@/lib/use-keeping-preview";
import "./events-table.css";

export interface EventRow {
  id: string;
  name: string;
  /**
   * The status word and its tone — the state machine's chip (`listWordOf`, PR 6),
   * or "Dates passed, not launched" by the machine's own warning. Worked out on
   * the server and only drawn here: this list held a copy of the chip's words
   * (`STATUS_META`) and a test of the dates of its own.
   */
  word: { label: string; tag: string };
  dates: string;
  course: string;
  players: number;
  isActive: boolean;
  hasAccess: boolean;
  /** Organizer on this event — the bar for copying and deleting it. */
  isOrganizer: boolean;
  /**
   * A casual round rather than a tournament — and temporary with it.
   *
   * This list is headed "Your tournaments" and counts what is in it, so a
   * Sunday fourball sat in it as one: same columns, same weight, nothing
   * saying it deletes itself in a day. A club with one championship and three
   * quick rounds was told it had four tournaments.
   *
   * It also appeared in "Start from" as something to copy a new tournament
   * OUT of, which is offering a round of golf as a template for a
   * competition.
   *
   * Optional so the two callers that do not know yet behave exactly as they
   * did — absent means "a tournament", which is what everything in this list
   * used to be.
   */
  isCasual?: boolean;
  /**
   * How it is told apart from another tournament of the same name — its dates the club's way,
   * and "#2" where they are shared too (`tellApart`). Empty when its name is its own.
   */
  toldApart?: string;
  /** The seasons its copy could count for; undefined when there is nothing to ask, and always said. */
  season: CopySeasonAsk | undefined;
}

/** Said where the bin is pressed by somebody who may not delete (`deleteEvent`'s one refusal). */
const ONLY_THE_ORGANIZER = "Only an organizer of this tournament can delete it.";

export function EventSwitcher({
  events,
  organizations = [],
  createSlot,
}: {
  events: EventRow[];
  /**
   * The organizations this person may create in — see
   * `organizationsForOrganizer`. Asked only when there is more than one.
   */
  organizations?: Array<{ id: string; name: string; kind: string }>;
  /**
   * THE ONE CREATE, while the Events screen is shown (R5): drawn in place of this switcher's own create form (a name, a
   * starting point, a shape). Absent, the form below is drawn unchanged. Copying a tournament is the dashboard's
   * "Copy last event" while the slot is there.
   */
  createSlot?: ReactNode;
}) {
  const consoleOutfit = useOrgProfile();
  const [name, setName] = useState("");
  // Each caption below is a real <label> for its control, so a screen reader
  // says "Start from, combo box" rather than an unnamed "combo box".
  const fid = useId();
  const router = useRouter();

  const keep = useKeepingPreview();
  /**
   * SWITCH, THEN GO THERE (2026-09-25).
   *
   * "Manage" switched the active tournament and left the organizer on this
   * list: the only visible change was the button turning into "Managing". A
   * newcomer clicking Manage expects to be taken into the tournament. So it
   * goes there — the dashboard for a tournament, score entry for a quick round
   * (where `NewMatchForm` sends a new one).
   *
   * CREATE AND COPY TOO. This note first said "creating one here already does
   * exactly that (`createEvent` redirects to /dashboard)". It did not:
   * `createEvent` / `cloneEvent` end with `return { ok: true }`. (A delete
   * stays on this list, with one line saying what went: `deleteEvent`.) Walking the
   * screen as a newcomer on 2026-09-26 showed it — "Create tournament" made the
   * tournament and left them on this list with nothing visibly done. So the
   * Create button below navigates on success as well.
   *
   * The navigation lives HERE rather than as a redirect inside `switchEvent`
   * because `TournamentClashNotice` switches and then goes somewhere else of
   * its own choosing (/me, /group-games); a redirect in the action would
   * overrule it. Defined below, once `startTransition` exists.
   */
  const [confirmingId, setConfirmingId] = useState("");
  /** The row whose bin was pressed by somebody who may not delete it. */
  const [whyId, setWhyId] = useState("");
  // Deliberately defaults to a blank tournament even though copying is listed
  // first: anyone who clicks Create without reading gets exactly what that
  // button has always done, and copying stays a decision they made on purpose.
  const [source, setSource] = useState(DEFAULT_TEMPLATE_KEY);
  /**
   * HOW IT IS PLAYED, WHICH THIS SCREEN NEVER ASKED.
   *
   * `createEvent(name, source)` was called with no shape at all, so every
   * tournament created from here became a series of rounds — the fallback in
   * `shapeOf` — and nothing on the screen said so. That is the path a
   * RETURNING organizer uses: `/choose` is for people who have none yet, and
   * this card is where everyone else creates anything.
   *
   * The consequence is not cosmetic. The shape decides whether standings carry
   * between rounds, whether there is a cut, and whether the bracket and
   * qualification screens exist at all — so a club medal built from here
   * arrived dressed as a league, with two screens it would never use.
   *
   * It opens on a single round (`shapeToOpenOn`), said in the box and changed
   * there, and follows what they start from until they answer it themselves.
   */
  const [shape, setShape] = useState<TournamentShape | "">(() => shapeToOpenOn(DEFAULT_TEMPLATE_KEY));
  const [shapeAnswered, setShapeAnswered] = useState(false);
  const startFrom = (from: string) => {
    setSource(from);
    if (!shapeAnswered) setShape(shapeToOpenOn(from));
  };
  /**
   * Whose tournament this is, when there is a choice.
   *
   * Defaults to the first, which IS the one that would have been chosen
   * silently — so nothing changes for somebody who does not touch it.
   */
  const [organizationId, setOrganizationId] = useState(organizations[0]?.id ?? "");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  /** A press on one row that failed, said in that row: the rest of the list, and a name being typed below it, stay. */
  const [rowRefused, setRowRefused] = useState<{ id: string; words: string } | null>(null);
  const onRow = (eventId: string, not: string, press: () => Promise<void>) =>
    startTransition(async () => {
      setRowRefused(null);
      const res = await inWords(
        async () => {
          await press();
          return { ok: true } as const;
        },
        { not, nothingTyped: true, event: eventId, anyEventOpen: true },
      );
      if (!res.ok) setRowRefused({ id: eventId, words: res.error });
    });
  const openIn = (eventId: string, to: string) =>
    onRow(eventId, "Not opened", async () => {
      await switchEvent(eventId);
      router.push(keep(to));
    });

  // Only tournaments this person organizes. A copy is created inside the source
  // tournament's organization, so anything less than organizer would let a
  // player create events in a club they merely play in — cloneEvent rejects it
  // regardless, but the list shouldn't offer what the action refuses.
  /**
   * A casual round is not a template for a tournament.
   *
   * `copyable` gated on being the organizer, which a quick round's creator
   * always is — so every Sunday fourball appeared in "Start from" as something
   * to build a club championship out of. A copy of one carries no field, no
   * rounds and no flights; what it carries is a two-player match's settings,
   * which is not a starting point anybody wants.
   */
  const copyable = events.filter((e) => e.isOrganizer && !e.isCasual);

  /**
   * The two lists this screen was showing as one.
   *
   * Split rather than filtered, because a quick round still has to be
   * reachable from here — it is where you go to switch back to the round you
   * set up an hour ago. What it must not do is be counted, headed and columned
   * as a tournament.
   */
  const tournaments = events.filter((e) => !e.isCasual);
  const casual = events.filter((e) => e.isCasual);
  const copyFrom = copyable.find((e) => e.id === copiedEventId(source));
  const [startOn, setStartOn] = useState("");
  const [endOn, setEndOn] = useState("");
  const season = useCopySeason(copyFrom?.season, copyFrom?.id ?? "", startOn);
  /**
   * WHOSE GOLF THE LIST SHOULD LEAD WITH — see `startFromGroups`.
   *
   * The SELECTED organization first, because somebody who runs a club and a
   * society is creating this one for exactly one of them, and the list should
   * follow the answer they just gave rather than the console they happen to
   * be standing in. Falls back to that console’s own outfit, which is the
   * only answer there is when they run one.
   */
  const listFor = organizations.find((o) => o.id === organizationId)?.kind ?? consoleOutfit.kind;
  const blurb = copyFrom
    ? `Copies the settings, rounds, courses and side games from ${copyFrom.name || "that tournament"} — never its players, scores, money or access codes. Its entry window and rounds move with the day you pick, and everything stays editable.`
    : templateFor(source).blurb + " Every setting stays editable afterwards.";

  const ready = !(!name.trim() || (!copyFrom && !shape) || (!!copyFrom && (!startOn || !!season.missing)));
  /** Create, from the button or from Enter in the name box (not the Enter that only finishes an accented or Japanese word). */
  const create = () => {
    if (pending || !ready) return;
    const copyId = copiedEventId(source);
    setError("");
    startTransition(async () => {
      const res = await inWords(
        async (): Promise<{ ok: boolean; error?: string }> =>
          copyId
            ? await cloneEvent(copyId, name, { startOn, endOn, countsFor: season.countsFor })
            : ((await createEvent(name, source, shape, undefined, organizationId || undefined)) ?? { ok: true }),
        { not: "Not created", anyEventOpen: true, ...(copyId ? { event: copyId } : {}) },
      );
      // Refused, or never answered: the name stays in the box (2026-11-01). A refused name offers a free one, and the organizer
      // edits what they typed rather than typing it all again.
      if (!res.ok) setError(res.error ?? "Could not create the tournament.");
      // Into the tournament just made — see the note on `openIn`.
      else {
        setName("");
        router.push(keep(landingAfterCreate(copyId ? "copied" : "created")));
      }
    });
  };

  return (
    <>
    <div className="card elev-sm" style={{ marginBottom: 16 }}>
      <div className="card-head">
        <span className="card-title" style={{ fontSize: 15 }}>Your tournaments</span>
        {/* Counts TOURNAMENTS. It counted `events.length`, so a club with one
            championship and three Sunday fourballs was told it had four
            tournaments — under a heading that says exactly what it means. */}
        <span className="text-muted" style={{ fontSize: 13 }}>{tournaments.length} total</span>
      </div>

      <div className="table-scroll events-scroll">
        <table className="table events-table" style={{ fontSize: 13 }}>
          <thead>
            <tr>
              <th>Tournament</th>
              <th>Status</th>
              <th>Course</th>
              <th style={{ textAlign: "right" }}>Players</th>
              <th style={{ width: 120 }} />
            </tr>
          </thead>
          <tbody>
            {tournaments.map((e) => {
              const s = e.word;
              return (
                <tr key={e.id} style={e.isActive ? { background: "var(--color-accent-900)" } : undefined}>
                  <td style={{ fontWeight: 500 }}>
                    {e.name || "Untitled"}
                    <div className="text-muted" style={{ fontSize: 13 }}>
                      {e.toldApart || e.dates || "No dates set"}
                    </div>
                    {/* With the one create drawn, each tournament its organizer may copy carries its own Copy press (R5b). */}
                    {createSlot && e.isOrganizer && <CopyThisEvent eventId={e.id} eventName={e.name} seasons={e.season} />}
                    {whyId === e.id && (
                      // Information, not an error (the panel, 30 Oct): said politely, in the muted style.
                      <div className="text-muted" role="status" style={{ fontSize: 13, fontWeight: 400, marginTop: 4 }}>
                        {ONLY_THE_ORGANIZER}
                      </div>
                    )}
                    {rowRefused?.id === e.id && (
                      <p className="form-error" role="alert" style={{ fontWeight: 400, marginTop: 4 }} ref={bringIntoView}>{rowRefused.words}</p>
                    )}
                  </td>
                  <td><span className={`tag ${s.tag}`}>{s.label}</span></td>
                  <td className="text-muted" data-label="Course">{e.course || "—"}</td>
                  <td className="ev-players" data-label="Players">{e.players}</td>
                  <td className="ev-actions">
                    {/* ONE SLOT FOR THE BIN ON EVERY ROW (Ajay, 2026-10-26: the
                        buttons did not line up). The bin was drawn only for an
                        organizer, so Manage sat 40px further right on every row
                        without one. Now every row keeps the slot, and a row its
                        reader may not delete says why when the bin is pressed. */}
                    <div data-row-actions className="ev-grid">
                      {confirmingId === e.id ? (
                        <div className="ev-confirm" style={{ display: "flex" }}>
                          {/* Says what goes with it: the bin deletes the field
                              and every card too (`deleteEvent` cascades). */}
                          <span className="text-muted ev-question">
                            {e.players > 0 ? `Delete with its ${e.players} ${e.players === 1 ? "player" : "players"} and every score? This is permanent and cannot be undone.` : "Delete? This is permanent and cannot be undone."}
                          </span>
                          {/* NAMED. Every control in this table acted on a
                              row and said only what it did — twelve identical
                              "Delete tournament" buttons to anyone reading by
                              name, and a "Confirm delete" that destroys a
                              tournament without saying which. */}
                          <button type="button" className="btn btn-icon" title={`Delete ${e.name || "this tournament"} for good`} aria-label={`Delete ${e.name || "this tournament"} for good`} disabled={pending} style={{ color: "var(--color-danger)" }} onClick={() => onRow(e.id, "Not deleted", () => deleteEvent(e.id))}>
                            <Icon name="check" />
                          </button>
                          <button type="button" className="btn btn-icon" title={`Keep ${e.name || "this tournament"}`} aria-label={`Keep ${e.name || "this tournament"}`} onClick={() => setConfirmingId("")}>
                            <Icon name="x" />
                          </button>
                        </div>
                      ) : (
                        <>
                          {e.isActive ? (
                            <span className="tag tag-outline">Managing</span>
                          ) : e.hasAccess ? (
                            <button type="button" className="btn btn-secondary" aria-label={`Manage ${e.name || "this tournament"}`} disabled={pending} onClick={() => openIn(e.id, "/dashboard")}>
                              Manage
                            </button>
                          ) : (
                            <span className="text-muted" style={{ fontSize: 13 }}>No access</span>
                          )}
                          {e.isOrganizer ? (
                            <button type="button" className="btn btn-icon" title={`Delete ${e.name || "this tournament"}`} aria-label={`Delete ${e.name || "this tournament"}`} disabled={pending} onClick={() => { setWhyId(""); setConfirmingId(e.id); }}>
                              <Icon name="trash" />
                            </button>
                          ) : (
                            <button type="button" className="btn btn-icon" title={ONLY_THE_ORGANIZER} aria-label={`Why can't I delete ${e.name || "this tournament"}?`} aria-expanded={whyId === e.id} style={{ opacity: 0.6, border: "1px dashed var(--color-divider)" }} onClick={() => setWhyId(whyId === e.id ? "" : e.id)}>
                              <Icon name="trash" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* THE QUICK ROUNDS, on their own and saying what they are.

          They were in the table above: same columns, same weight, counted in
          the same total, and nothing anywhere saying they delete themselves
          after a day. Somebody with a championship and three Sunday fourballs
          read "4 tournaments" and had no way to tell which was which.

          Still listed, because this is where you come to switch back to the
          round you set up an hour ago. Just not listed as a tournament. */}
      {casual.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span className="card-kicker">Quick rounds</span>
            <span className="text-muted" style={{ fontSize: 13 }}>
              Temporary — each is deleted once nobody has scored on it for about a day
            </span>
          </div>
          <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
            {casual.map((e) => (
              <div
                key={e.id}
                className="mini-row"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  flexWrap: "wrap",
                  padding: "6px 8px",
                  borderRadius: 6,
                  background: e.isActive ? "var(--color-accent-900)" : "transparent",
                }}
              >
                <Icon name="clock" style={{ flex: "none" }} />
                <span style={{ fontWeight: 500, minWidth: 0 }}>{e.name || "Untitled round"}</span>
                <span className="text-muted" style={{ fontSize: 13 }}>
                  {e.players} player{e.players === 1 ? "" : "s"}
                </span>
                <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
                  {e.isActive ? (
                    <span className="tag tag-outline">Open</span>
                  ) : e.hasAccess ? (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={`Open ${e.name || "this round"}`}
                      disabled={pending}
                      onClick={() => openIn(e.id, "/entry")}
                    >
                      Open
                    </button>
                  ) : (
                    <span className="text-muted" style={{ fontSize: 13 }}>No access</span>
                  )}
                  {e.isOrganizer && (
                    <button
                      type="button"
                      className="btn btn-icon"
                      title={`Delete ${e.name || "this round"}`}
                      aria-label={`Delete ${e.name || "this round"}`}
                      disabled={pending}
                      onClick={() => setConfirmingId(e.id)}
                    >
                      <Icon name="trash" />
                    </button>
                  )}
                </div>
                {/* The same confirm the table above uses, because deleting a
                    round somebody is mid-way through is just as permanent. */}
                {confirmingId === e.id && (
                  <div style={{ display: "flex", gap: 6, alignItems: "center", width: "100%" }}>
                    <span className="text-muted" style={{ fontSize: 13 }}>Delete this round? This is permanent and cannot be undone.</span>
                    <button
                      type="button"
                      className="btn btn-icon"
                      title={`Delete ${e.name || "this round"} for good`}
                      aria-label={`Delete ${e.name || "this round"} for good`}
                      disabled={pending}
                      style={{ color: "var(--color-accent-200)" }}
                      onClick={() => onRow(e.id, "Not deleted", () => deleteEvent(e.id))}
                    >
                      <Icon name="check" />
                    </button>
                    <button type="button" className="btn btn-icon" title="Cancel" onClick={() => setConfirmingId("")}>
                      <Icon name="x" />
                    </button>
                  </div>
                )}
                {rowRefused?.id === e.id && (
                  <p className="form-error" role="alert" style={{ width: "100%" }} ref={bringIntoView}>{rowRefused.words}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {!createSlot && (
      <>
      <div id="new-tournament" style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", borderTop: "1px solid var(--color-divider)", paddingTop: 12, marginTop: 4, scrollMarginTop: 80 }}>
        <div className="field" style={{ flex: 1, minWidth: 220 }}>
          <label htmlFor={`${fid}-name`}>Create a new tournament</label>
          <input id={`${fid}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && create()} placeholder="e.g. Club Championship 2026" />
        </div>
        <div className="field" style={{ flex: 1, minWidth: 220 }}>
          <label htmlFor={`${fid}-source`}>Start from</label>
          {/* ONE SOURCE, SHARED WITH THE PICKER'S FORM — see `startFromGroups`.
              This built its own list and `CreateFirstTournament` built another,
              and the two had drifted into different answers to the same
              question: this one offered a copy and no suggestions, that one
              offered suggestions and no copy. */}
          <select id={`${fid}-source`} className="input" value={source} onChange={(e) => startFrom(e.target.value)}>
            {startFromGroups({ copyable, shape, orgKind: listFor }).map((group) => {
              const options = group.options.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ));
              return group.label === "" ? options : (
                <optgroup key={group.label} label={group.label}>{options}</optgroup>
              );
            })}
          </select>
        </div>
        {/* A COPY IS GIVEN ITS FIRST DAY, as "Copy last event" gives one — one rule
            for every door to a copy (`CopyDayFields`, setup audit item 8). */}
        {copyFrom && <CopyDayFields startOn={startOn} endOn={endOn} onStartOn={setStartOn} onEndOn={setEndOn} />}
        {copyFrom && <CopySeasonField season={season} disabled={pending} />}
        {/* WHOSE, when this person runs more than one outfit.

            A copy keeps its source's organization, so the question only
            applies to a tournament being created fresh — the same reason the
            shape is not asked there. */}
        {!copyFrom && organizations.length > 1 && (
          <div className="field" style={{ flex: 1, minWidth: 220 }}>
            <label htmlFor={`${fid}-org`}>Who is this for?</label>
            <select
              id={`${fid}-org`}
              className="input"
              value={organizationId}
              onChange={(e) => setOrganizationId(e.target.value)}
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </div>
        )}
        {/* Not asked when COPYING: a copy is played the way its source was,
            and offering the question there would let the two disagree. */}
        {!copyFrom && (
          <div className="field" style={{ flex: 1, minWidth: 220 }}>
            <label htmlFor={`${fid}-shape`}>How is it played?</label>
            <select
              id={`${fid}-shape`}
              className="input"
              value={shape}
              onChange={(e) => {
                setShapeAnswered(true);
                setShape(e.target.value as TournamentShape | "");
              }}
            >
              <option value="">Choose…</option>
              {TOURNAMENT_SHAPES.map((s) => (
                <option key={s.key} value={s.key}>{s.label}</option>
              ))}
            </select>
          </div>
        )}
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending || !ready}
          onClick={create}
        >
          <Icon name="plus" /> Create tournament
        </button>
      </div>
      {/* Why the button is dead, naming the step that is actually outstanding.
          Create used to be enabled with an empty name and silently made
          "New Tournament"; now it says what it wants. */}
      {!pending && !ready && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {!name.trim()
            ? "Name it first."
            : copyFrom
              ? (startOn && season.missing) || "Pick the day it is played — the entry window and rounds move with it."
              : "Say how it's played — that decides what the rest of setup asks."}
        </p>
      )}
      <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>{blurb}</p>
      {/* A refusal (a name in play, a name too long) is said where the press was. */}
      {error && <p className="form-error" role="alert" ref={bringIntoView}>{error}</p>}
      </>
      )}

      {/* THE CASUAL ROUND IS NOT AN ORGANIZER FEATURE, and the card that
          used to sit here has gone.

          Ajay, 2026-09-18: "since you are doing casual round, take it out
          from organizer side and made it player side." A quick round belongs
          to a PERSON. `casual-rounds-are-the-free-tier` is explicit that
          anything making it look like club software is a bug rather than a
          missing feature, and this screen is the club's create-a-tournament
          screen — six templates, every one of them a tournament.

          ITS DOORS ARE STILL OPEN, and deliberately. `/choose` is where
          somebody with no tournament at all lands, and `/me` is the player
          app. Both are the person rather than the committee.

          WHAT REMOVING IT COSTS, because the record said why it was added:
          two abandoned draft events in the development database, five
          minutes apart, zero players, rounds left on the default. Somebody
          wanting one match built a tournament twice and gave up. If that
          recurs, the answer is a better door on /choose, not this one
          back. */}
    </div>
    {/* After the panel, never inside it: the create is a card of its own, and in here it lost its width on a phone. */}
    {createSlot}
    </>
  );
}
