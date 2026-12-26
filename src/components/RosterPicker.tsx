"use client";
import { indexLabel } from "@/lib/domain/handicap-label";
import { useMemo, useState, useTransition } from "react";
import Link from "@/components/RoomLink";
import { addMembersToEvent, addWholeRosterToEvent } from "@/app/actions/roster";
import { listNames } from "@/lib/format";
import { CODES_TURNED_ON, rosterNoEmailYet } from "@/lib/domain/entry-standing";
import {
  afterWholeRoster,
  beforeSelectAll,
  beforeWholeRoster,
  leftOutLines,
  NOBODY_LEFT_TO_ADD,
  notInTheField,
  PRESS_IT_AGAIN,
  rowWhy,
  sharesAName,
  wholeRosterButton,
  type LeftOut,
} from "@/lib/domain/roster-entry";
import { inWords, mayHaveGoneThrough, type PressFailure } from "@/lib/press-in-words";
import { useGolfTerms } from "./GolfTermsProvider";
import type { RosterCandidate } from "@/lib/services/roster";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import { ImportMembersButton } from "./ImportMembers";

/** What a press that did not go says first. The ticks are still on the screen, so nothing is said about copying anything. */
const A_PRESS = { not: "Nobody was added", nothingTyped: true };

/**
 * Fill a field from the club roster.
 *
 * The point of a roster is that the second tournament of a season shouldn't
 * mean retyping the first one's field — so this sits above the manual add form
 * and is the fastest path in: search, tick, add.
 *
 * Or everybody at once (20 Dec 2026): at a small club the roster IS the field, and "Select all, then Add" was two presses
 * of a first event. One press puts in everybody who can go in, and says how many before it and who was left out after it.
 */
export function RosterPicker({
  candidates,
  eventName,
  locked,
  whole = null,
}: {
  candidates: RosterCandidate[];
  eventName: string;
  locked: boolean;
  /** The one press for the whole roster: `places` left in the field (null: no limit). Null where it is not offered, after publish. */
  whole?: { places: number | null } | null;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState("");
  /**
   * Whether that outcome actually entered anybody.
   *
   * The result line was rendered with a green tick whatever it said, so
   * "Added 0 · no email for Aisha Rahman, Andre Costa, Ben Carter and 1 other
   * — not entered" arrived under a success mark. Measured on 2026-09-09
   * against a club roster with no addresses on it: four members picked, four
   * refused, and the screen ticked it.
   *
   * A run that entered nobody is not a success, and a tick over a sentence
   * that says so is the screen disagreeing with itself — the reader believes
   * the icon, goes to the field, and finds it empty.
   */
  const [entered, setEntered] = useState(true);
  const [error, setError] = useState("");
  /** Who the one press left out, named under its answer; and which button the answer belongs beside. */
  const [leftOut, setLeftOut] = useState<LeftOut[]>([]);
  const [answerFor, setAnswerFor] = useState<"whole" | "ticks">("ticks");
  const [pending, startTransition] = useTransition();
  // The club's golf words: a {cart} is a buggy in Britain.
  const golfWords = useGolfTerms();

  const available = candidates.filter((c) => !c.entered);
  /**
   * WHO CANNOT BE ENTERED YET, SAID BEFORE ANYBODY TICKS THEM (2026-09-26).
   *
   * Walking the app as a new organizer: eight members ticked, "Add 8 members"
   * pressed, and the answer was "Added 0 · no mobile for …". The rule is right
   * — that tournament collected a mobile from every entrant (in 2026-09 every
   * free club's did; since 2026-10-21 only one whose organizer asks) — but learning it after
   * the click, eight times over, is the fault. `missing` is the same answer the
   * add action refuses on (`contactGap`), so the row can say it first.
   */
  // Only a mobile, since 2026-11-07: a member without an email is entered (`ContactNeeds`).
  const missingCount = available.filter((c) => c.missing).length;

  // Who the one press would put in, as the server will answer it (`planWholeRoster`). One member alone is a tick.
  // The press sends WHO, in this order, and not only the number on the button: the club puts them in only if they are still the ones.
  const everybody = available.filter((c) => !c.leftOut).map((c) => c.id);
  const wouldStayOut = candidates.flatMap((c) => (c.leftOut ? [{ name: c.name, why: c.leftOut }] : []));
  const offerWhole = whole !== null && !locked && everybody.length >= 2;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return available;
    return available.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.memberNumber.toLowerCase().includes(q),
    );
  }, [available, query]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Who "Select all" would put in beside somebody of their own name. The one press leaves them out; a tick does not.
  const sameNames = offerWhole ? 0 : visible.filter((c) => !c.missing && sharesAName(c.leftOut)).length;

  const allVisibleSelected = visible.length > 0 && visible.every((c) => selected.has(c.id));

  const startAnswer = (beside: "whole" | "ticks") => {
    setError("");
    setResult("");
    setLeftOut([]);
    setAnswerFor(beside);
  };

  /** Entered, and said: a member may play without an email (2026-11-07). */
  const alsoSaid = (r: { noEmailYet: string[]; codesTurnedOn?: boolean }) =>
    [
      r.noEmailYet.length ? rosterNoEmailYet(listNames(r.noEmailYet), golfWords) : "",
      r.codesTurnedOn ? CODES_TURNED_ON : "",
    ].filter(Boolean);

  /** A press that did not answer as expected. Where nobody can say whether they went in, pressing again is safe, and it says so. */
  const notAdded = (r: { error?: string; failed?: PressFailure }) =>
    setError(mayHaveGoneThrough(r.failed) ? PRESS_IT_AGAIN : (r.error ?? "Nobody was added. Press it again."));

  const addEverybody = () => {
    startAnswer("whole");
    startTransition(async () => {
      const r = await inWords(() => addWholeRosterToEvent(everybody), A_PRESS);
      if (!r.ok || !("added" in r)) {
        notAdded(r);
        return;
      }
      setResult([afterWholeRoster(r), ...alsoSaid(r)].join(" "));
      setEntered(r.added > 0);
      setLeftOut(r.leftOut);
      setSelected(new Set());
    });
  };

  const add = () => {
    startAnswer("ticks");
    const ids = [...selected];
    if (ids.length === 0) return;
    startTransition(async () => {
      const r = await inWords(() => addMembersToEvent(ids), A_PRESS);
      if (!r.ok || !("added" in r)) {
        notAdded(r);
        return;
      }
      const bits = [`Added ${r.added}`];
      if (r.waitlisted) bits.push(`${r.waitlisted} waitlisted`);
      if (r.skipped) bits.push(`${r.skipped} already in the field`);
      if (r.needPhone.length) bits.push(`no mobile for ${listNames(r.needPhone)} — not entered`);
      /**
       * And what to DO about it, when the answer is nobody.
       *
       * The line stated an outcome and stopped. A club whose roster was
       * imported from a membership list — which the roster deliberately
       * allows to carry no addresses — reads "Added 0", four names, and has
       * no idea that the remedy is one screen away or that it is a remedy.
       * The "Manage members" link is at the top of this card, so the sentence
       * only has to point at it.
       */
      if (r.added === 0 && r.needPhone.length) {
        bits.push("add their details under Manage members, then pick them again");
      }
      setResult([`${bits.join(" · ")}.`, ...alsoSaid(r)].join(" "));
      setEntered(r.added > 0 || r.waitlisted > 0);
      // Only what was actually entered clears. Leaving the refused members
      // ticked is the difference between "pick those four again" and "which
      // four were they?" — and the names in the line above are truncated at
      // three.
      setSelected(
        r.added === 0 && r.needPhone.length
          ? new Set(ids)
          : new Set(),
      );
    });
  };

  // What the last press did, or why it did not, drawn beside the button that was pressed.
  const answer = (
    <>
      {error && (
        <p className="form-error">
          <Icon name="warning-circle" /> {error}
        </p>
      )}
      {result && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {/* The mark follows the sentence. See `entered` above for the run
              this was written for. */}
          {entered ? (
            <Icon name="check-circle" style={{ color: "var(--color-accent-2-200)" }} />
          ) : (
            <Icon name="warning-circle" style={{ color: "var(--color-danger)" }} />
          )}{" "}
          {result}
        </p>
      )}
      {result && leftOut.length > 0 && (
        <div style={{ fontSize: 13 }}>
          <strong>Not added</strong>
          <StayedOut who={leftOut} />
        </div>
      )}
    </>
  );

  return (
    <div className="card elev-sm" style={{ gap: 10 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span className="card-title" style={{ fontSize: 15 }}>Add from the club roster</span>
        <Link href="/roster" className="text-muted" style={{ fontSize: 13, marginLeft: "auto" }}>
          Manage members <Icon name="arrow-right" />
        </Link>
      </div>

      {offerWhole && whole && (
        <div style={{ display: "grid", gap: 8 }}>
          <p style={{ fontSize: 13, margin: 0 }}>
            {beforeWholeRoster(everybody.length, whole.places, candidates.filter((c) => c.entered && !c.leftOut).length)}
          </p>
          {wouldStayOut.length > 0 && (
            <MoreInfo short={`${wouldStayOut.length} will be left out. See who, and why`}>
              <StayedOut who={wouldStayOut} />
            </MoreInfo>
          )}
          <button
            type="button"
            className={`btn ${selected.size === 0 ? "btn-primary" : "btn-secondary"} btn-block`}
            disabled={pending}
            onClick={addEverybody}
          >
            <Icon name="users" /> {pending && answerFor === "whole" ? "Adding…" : wholeRosterButton(everybody.length, eventName)}
          </button>
        </div>
      )}
      {answerFor === "whole" && answer}

      {candidates.length === 0 ? (
        <>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            The roster is empty. Everyone you add below — or import by CSV — joins it automatically, so next
            season&rsquo;s field is a few clicks rather than a retype. Or bring in your whole members list now and
            tick who is playing.
          </p>
        </>
      ) : available.length === 0 ? (
        <>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>{NOBODY_LEFT_TO_ADD}</p>
          {/* Until the press that left them out says so itself, just above. */}
          {wouldStayOut.length > 0 && !(result && leftOut.length > 0) && (
            <MoreInfo short={notInTheField(wouldStayOut.length)}>
              <StayedOut who={wouldStayOut} />
            </MoreInfo>
          )}
        </>
      ) : (
        <>
          <input
            className="input"
            aria-label="Search members"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${available.length} member${available.length === 1 ? "" : "s"}…`}
          />

          {missingCount > 0 && (
            // The count in one line, what to do about it an ⓘ away (2026-10-05).
            <MoreInfo
              warn
              short={
                missingCount === available.length
                  ? "None of these members can be entered yet"
                  : `${missingCount} of these members can't be entered yet`
              }
            >
              Each is missing a contact detail this tournament needs, marked below. Add it under{" "}
              <Link href="/roster" style={{ textDecoration: "underline" }}>Manage members</Link>, then pick
              them here.
            </MoreInfo>
          )}

          {sameNames > 0 && <p style={{ fontSize: 13, margin: 0, color: "var(--color-text)" }}>{beforeSelectAll(sameNames)}</p>}

          <label
            style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13 }}
            className="text-muted"
          >
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={() => setSelected(allVisibleSelected ? new Set() : new Set(visible.map((c) => c.id)))}
            />
            Select all {query.trim() ? "matching" : ""}
          </label>

          <div
            style={{
              maxHeight: 240,
              overflowY: "auto",
              border: "1px solid var(--color-divider)",
              borderRadius: "var(--radius-md)",
            }}
          >
            {visible.map((c) => (
              <label
                key={c.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "7px 10px",
                  fontSize: 13,
                  borderBottom: "1px solid var(--color-divider)",
                  cursor: "pointer",
                }}
              >
                <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", overflowWrap: "anywhere" }}>
                  {c.name}
                  {c.memberNumber && (
                    <span className="text-muted" style={{ fontSize: 13, marginLeft: 5 }}>#{c.memberNumber}</span>
                  )}
                  {/* Said BEFORE the tick — see `missingCount` above. One line each: what stops them, or else what to check first. */}
                  {c.missing ? (
                    <span style={{ display: "block", fontSize: 13, color: "var(--color-accent-200)" }}>
                      Needs a mobile number
                    </span>
                  ) : (
                    rowWhy(c.leftOut) && (
                      <span style={{ display: "block", fontSize: 13, color: "var(--color-text-muted)" }}>{rowWhy(c.leftOut)}</span>
                    )
                  )}
                </span>
                <span className="text-muted" style={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
                  {indexLabel(c)}
                  {c.handicapType === "9" ? " (9)" : ""}
                </span>
              </label>
            ))}
            {visible.length === 0 && (
              <p className="text-muted" style={{ fontSize: 13, margin: 0, padding: "10px" }}>
                No members match that search.
              </p>
            )}
          </div>

          <button
            type="button"
            className={`btn ${offerWhole && selected.size === 0 ? "btn-secondary" : "btn-primary"} btn-block`}
            disabled={pending || locked || selected.size === 0}
            onClick={add}
          >
            <Icon name="user-plus" />{" "}
            {pending && answerFor === "ticks"
              ? "Adding…"
              : selected.size === 0
                ? `Add to ${eventName}`
                : `Add ${selected.size} ${selected.size === 1 ? "member" : "members"} to ${eventName}`}
          </button>
        </>
      )}

      {/* Cut A (event-first, 15 Nov 2026): the members list is offered here,
          never asked for before the first event. Outside the branches above, so
          its answer stays on screen when the list it fills replaces "empty". */}
      <ImportMembersButton />

      {answerFor === "ticks" && answer}
    </div>
  );
}

/** Who one press leaves out: a line for each reason, every name in full. */
function StayedOut({ who }: { who: readonly LeftOut[] }) {
  return (
    <ul style={{ margin: "4px 0 0", paddingLeft: 18, overflowWrap: "anywhere" }}>
      {leftOutLines(who).map((l) => (
        <li key={l.why}>
          {l.words}: {l.names}
        </li>
      ))}
    </ul>
  );
}
