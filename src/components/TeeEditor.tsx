"use client";
import { useId, useRef, useState, useTransition } from "react";
import { bringIntoView } from "@/lib/bring-into-view";
import { inWords } from "@/lib/press-in-words";
import type { CourseResult } from "@/lib/domain/course-payload";
import { saveTee, deleteTee } from "@/app/actions/courses";
import { courseHandicap, STANDARD_SLOPE } from "@/lib/domain/handicap";
import { figureOr, readDecimal, readWhole } from "@/lib/domain/decimal-text";
import { scoredCardPar, teeCard, teeParToStore } from "@/lib/domain/tee-par";
import { teeNote } from "@/lib/domain/venue";
import { REMOVE_TEES_NOTE } from "@/lib/domain/tees-held";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import { MoreInfo } from "./MoreInfo";
import { SeenLine } from "./SeenLine";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";

export interface TeeRow {
  id: string;
  name: string;
  gender: string;
  courseRating: number;
  slopeRating: number;
  par: number;
  /** The set's OWN card (`Tee.pars`), or null where it inherits the course's. Required: the board reads it. */
  pars: readonly number[] | null;
  rated: boolean;
}

/** The boxes of a set, each sent on an edit only when it was typed in. */
type TeeBox = "name" | "gender" | "courseRating" | "slopeRating" | "par";

/**
 * The tees a course is played from, and their ratings.
 *
 * This is where a Handicap Index becomes the strokes a player actually
 * receives. Without a Course Rating and Slope the app scores everyone off
 * their raw index, which understates strokes on a hard course and overstates
 * them on an easy one — and makes a member-guest with mixed tees impossible to
 * settle fairly.
 *
 * The worked example under the form is deliberate. Slope and rating are
 * abstract numbers off the back of a scorecard, and an organizer typing them
 * has no way to tell a right answer from a transposed one. Showing what a
 * 14.0 index becomes turns a guess into something checkable.
 */
export function TeeEditor({
  courseId,
  tees,
  canEdit,
  cardPars,
  defaultOpen = false,
  anyEventOpen = false,
}: {
  courseId: string;
  tees: TeeRow[];
  canEdit: boolean;
  /**
   * THE COURSE'S CARD (its hole pars), or null when it has none. Required: the strokes are worked
   * from the par of the card the holes are scored on (GP-1a, `scoredCardPar`), so where there is a
   * card its par is shown and nobody is asked for one (F3).
   */
  cardPars: readonly number[] | null;
  /**
   * Start unfolded.
   *
   * For the course somebody deep-linked to from score entry — arriving at a
   * card you were sent to correct, to find it folded away, is the disclosure
   * working against the link.
   */
  defaultOpen?: boolean;
  /** On the club's own screen no event need be open: what a press that got no answer says to somebody signed out (`inWords`). */
  anyEventOpen?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  // One of these per course on the screen, so each one's boxes need names of their own.
  const uid = useId();
  /**
   * OPEN IS DECIDED ONCE, AND THEN IT IS THE PERSON'S. It was worked out on
   * every draw as "linked to, or has no tees" — so the moment the FIRST set was
   * saved the course had tees, the answer turned to no, and the panel folded
   * shut under the person who had just pressed Save. The rating they had typed
   * was gone from the screen before they could read it back, and a club adding
   * the women's rating next had to open it again. Found 2026-10-13 by the
   * first browser test to add a set of tees.
   */
  const [unfolded, setUnfolded] = useState(defaultOpen || tees.length === 0);
  const [error, setError] = useState("");
  /* WHERE it is said: a refusal of "Save tees" under that button, at the foot of the form; one
     from removing a set stays above it, by the list. Every refusal used to sit above the form,
     a screen above Save on a phone (round G247-1, "Slope Rating is between …", 2026-10-21). */
  const [errorFromSave, setErrorFromSave] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // THE BOARD'S OWN COMPOSITION (`cardParOf`, services/handicaps.ts): the set's own card where it has
  // one (`Tee.pars`), else the course's, else the typed par. The only place this screen works a par.
  const cardOfSet = (own: readonly number[] | null) => teeCard(own, cardPars);
  const parOfSet = (t: TeeRow) => scoredCardPar(cardOfSet(t.pars), t);
  const [draft, setDraft] = useState({
    name: "",
    gender: "any",
    courseRating: "",
    slopeRating: "",
    // Asked only where the course has no card, and never filled in for anybody: a 72 waiting in the box was
    // the commonest way a set came to disagree with its card (the Golf Pro's check, GP-1a).
    par: "",
  });

  /**
   * THE RATING AND SLOPE THE EDITOR WAS OPENED ON (D19-UNTOUCHED-BOX): sent with the press, so figures another screen saved meanwhile
   * are never put back unseen; a refusal names them, and they are what has been seen when Save is pressed again.
   */
  const seenFigures = useRef<Record<string, unknown> | null>(null);
  /**
   * THE BOXES TYPED IN, EACH ON ITS OWN (the review of 23 Dec, item 2, and its second read, B and C1; ruling rule 1, Q3: typing is
   * told by the input event): an edit sends the rating, the slope and the par each only when its own box was typed, so a rename
   * sends none of them and a rating typed sends no slope, on the first press or after a refusal. A figure another screen saved is
   * kept and said, never put back by a box nobody typed in.
   */
  const typedBoxes = useRef(new Set<TeeBox>());
  /** "Saved." and the figures another screen changed that this press kept (Q1). */
  const [notice, setNotice] = useState("");
  /**
   * AFTER A LOOK-AGAIN REFUSAL, A BOX NOBODY TYPED IN SHOWS WHAT THE CLUB HOLDS (the second read, B; Golf, "Two more", 1: the screen
   * redraws with the typing kept). It read the old figure, so pressed again it would have looked like the person's own.
   */
  const theClubsFiguresInUntypedBoxes = (changed: Record<string, unknown>) =>
    setDraft((d) => ({
      ...d,
      ...(typedBoxes.current.has("courseRating") || typeof changed.courseRating !== "number"
        ? {}
        : { courseRating: changed.courseRating ? String(changed.courseRating) : "" }),
      ...(typedBoxes.current.has("slopeRating") || typeof changed.slopeRating !== "number"
        ? {}
        : { slopeRating: changed.slopeRating ? String(changed.slopeRating) : "" }),
    }));
  const open = (t?: TeeRow) => {
    setError("");
    setNotice("");
    typedBoxes.current.clear();
    seenFigures.current = t ? { courseRating: t.courseRating, slopeRating: t.slopeRating } : null;
    if (t) {
      setDraft({
        name: t.name,
        gender: t.gender,
        courseRating: t.courseRating ? String(t.courseRating) : "",
        slopeRating: t.slopeRating ? String(t.slopeRating) : "",
        par: t.par ? String(t.par) : "",
      });
      setEditing(t.id);
    } else {
      setDraft({ name: "", gender: "any", courseRating: "", slopeRating: "", par: "" });
      setEditing("new");
    }
  };

  // The preview and the save both use the par the round is priced from: the card's, where there is one.
  const draftCard = cardOfSet(tees.find((t) => t.id === editing)?.pars ?? null);
  const previewPar = teeParToStore(draftCard, figureOr(readWhole(draft.par), 0));

  const save = () => {
    setError("");
    setErrorFromSave(true);
    // A TYPO IN A RATING IS SAID, NOT READ. `parseFloat("7l.3")` is 7 and
    // `parseInt("13O")` is 13. Each went to the server as the figure, and what
    // came back described a number nobody had typed — or, for "71.3x", nothing
    // came back at all and 71.3 was stored.
    const [rating, slope, par] = [readDecimal(draft.courseRating), readWhole(draft.slopeRating), readWhole(draft.par)];
    if (rating.kind === "unreadable") return setError("Course Rating: type a number like 71.3, or leave it empty.");
    if (slope.kind === "unreadable") return setError("Slope: type a whole number like 129, or leave it empty.");
    if (!draftCard && par.kind !== "number") return setError("Par: type the par for these tees, a whole number like 72.");
    const aSetOpened = !!editing && editing !== "new";
    // A new set sends every figure; an opened one, each only when its own box was typed (rule 1).
    const sends = (box: TeeBox) => !aSetOpened || typedBoxes.current.has(box);
    setNotice("");
    startTransition(async () => {
      const res: CourseResult = await inWords(() => saveTee(
        courseId,
        {
          // The name and who they are rated for as well: unsent, another desk's are kept.
          ...(sends("name") ? { name: draft.name } : {}),
          ...(sends("gender") ? { gender: draft.gender } : {}),
          ...(sends("courseRating") ? { courseRating: figureOr(rating, 0) } : {}),
          ...(sends("slopeRating") ? { slopeRating: figureOr(slope, 0) } : {}),
          // The par nobody typed is not sent: on a set with no card it is the set's own figure, and a rename would put it back.
          ...(sends("par") ? { par: draftCard ? previewPar : figureOr(par, 0) } : {}),
          ...(seenFigures.current ? { saw: seenFigures.current } : {}),
        },
        editing && editing !== "new" ? editing : undefined,
      ), { anyEventOpen });
      if (!res.ok && res.changed) seenFigures.current = res.changed;
      if (!res.ok && res.changed) theClubsFiguresInUntypedBoxes(res.changed);
      if (!res.ok) setError(res.error ?? "Couldn't save that.");
      else {
        setEditing(null);
        if (res.said) setNotice(res.said);
      }
    });
  };

  const remove = (id: string) => {
    setError("");
    setErrorFromSave(false);
    startTransition(async () => {
      const res = await inWords(() => deleteTee(id), { anyEventOpen, nothingTyped: true });
      if (!res.ok) setError(res.error ?? "Couldn't save that.");
    });
  };

  // What the numbers currently entered would do to a mid-handicapper.
  const previewSlope = figureOr(readWhole(draft.slopeRating), 0);
  const previewRating = figureOr(readDecimal(draft.courseRating), 0);
  const preview =
    previewSlope > 0 && previewPar > 0
      ? courseHandicap(14, { slopeRating: previewSlope, courseRating: previewRating, par: previewPar })
      : null;

  // S5: a rating far from the card's par is a warning beside the boxes before it is saved, never a stop.
  const draftNote = teeNote({ name: draft.name, courseRating: previewRating, slopeRating: previewSlope, par: previewPar }, draftCard);
  const draftQuestion = draftNote?.kind === "questioned" ? draftNote.words : null;

  const unrated = tees.filter((t) => !t.rated);

  /**
   * FOLDED AWAY BY DEFAULT, because on this screen it is the majority of the
   * page and almost never the reason anybody came.
   *
   * Measured on /event with the demo club's three courses: the page is
   * 7,630px — 9.4 phone screens — and the three tee tables are 2,175px of it,
   * 28%, all of it between "Courses" and "Players & scoring". A club with ten
   * courses on file would push the settings below it off the end of a very
   * long scroll. Ratings are set once when a venue is added and then read
   * perhaps twice a year; the settings underneath are what an organizer
   * actually comes back for.
   *
   * The SUMMARY still says what is in there — how many sets and their names —
   * so folding it removes the table, not the fact. A course with no sets at
   * all stays open, because then the disclosure would hide the only thing
   * worth doing here, and so does the course somebody has just deep-linked to
   * from score entry.
   */
  /**
   * NAMES, DE-DUPLICATED, because a set is named per gender.
   *
   * A club rates the same tees twice — "White men 69.1/126" and "White women
   * 74.6/135" are one set of markers with two ratings, which is how golf
   * works and how this table stores it. Listing them raw read "Black, Gold,
   * White, White, Green, Green", which looks like a data error to anybody who
   * does not already know that. The COUNT still says six; the names say which
   * markers.
   */
  const names = [...new Set(tees.map((t) => t.name))].join(", ");
  const summary =
    tees.length === 0
      ? "No tees yet"
      : `${tees.length} ${tees.length === 1 ? "set" : "sets"} — ${names}${
          unrated.length ? ` · ${unrated.length} unrated` : ""
        }`;

  return (
    <details
      open={unfolded}
      // The person's own fold is the one that is kept — see `unfolded`.
      onToggle={(e) => setUnfolded(e.currentTarget.open)}
      style={{ marginTop: 10 }}
      // A `summary` element is a real disclosure: keyboard-operable and
      // announced as one, which a div with an onClick is not.
    >
      <summary
        style={{
          cursor: "pointer",
          fontSize: 13,
          color: "var(--color-neutral-400)",
          padding: "4px 0",
          /* NO inline min-height. A first draft set 32 here under a comment
             claiming 44, which is the kind of wrong that survives because the
             number and the sentence are both right next to each other and
             neither is checked. The 44 belongs on a coarse pointer only — a
             mouse does not need a 44px row of text — and `globals.css` is
             where this app keeps that rule, for every disclosure rather than
             just this one. An inline value here would also beat it. */
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        <span className="card-kicker" style={{ margin: 0 }}>Tees &amp; ratings</span>
        <span style={{ fontWeight: 400 }}>{summary}</span>
      </summary>
    <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {canEdit && (
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: "2px 10px", fontSize: 13, marginLeft: "auto" }}
            disabled={pending}
            onClick={() => open()}
          >
            <Icon name="plus" /> Add tees
          </button>
        )}
      </div>

      {tees.length === 0 ? (
        // One line, the reason an ⓘ away (Ajay, 2026-10-05).
        <MoreInfo warn short="No tees yet — net scores use raw handicap index.">
          Without a Course Rating and Slope, net scores use each player&apos;s raw handicap index —
          which is a few strokes out on most courses, and further out the harder the course plays.
        </MoreInfo>
      ) : (
        <div className="table-scroll">
          <table className="table" style={{ fontSize: 13 }}>
            <thead>
              <tr>
                <th>Tees</th>
                <th>For</th>
                <th style={{ textAlign: "right" }}>Rating</th>
                <th style={{ textAlign: "right" }}>Slope</th>
                <th style={{ textAlign: "right" }}>Par</th>
                {/* The one column whose heading does not explain itself, and
                    the explanation was in a `title`. Said under the table
                    instead — a column header has no room for a sentence, and
                    a tooltip has no reader on a phone. */}
                <th style={{ textAlign: "right" }}>14.0 plays</th>
                {/* 34px a button, 4px between them, and `--space-3` of cell
                    padding each side: 92. It said 70, which is less than the
                    two buttons alone, so the second one wrapped under the
                    first and every row of the table grew to 85px to hold the
                    stack. See the cell below. */}
                {canEdit && <th style={{ width: 96 }} />}
              </tr>
            </thead>
            <tbody>
              {tees.map((t) => (
                <tr key={t.id}>
                  <td style={{ fontWeight: 500 }}>{t.name}</td>
                  <td className="text-muted">{t.gender === "any" ? "—" : t.gender}</td>
                  <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {t.courseRating || "—"}
                  </td>
                  <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {t.slopeRating || "—"}
                  </td>
                  <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{parOfSet(t) || "—"}</td>
                  <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
                    {t.rated
                      ? courseHandicap(14, {
                          slopeRating: t.slopeRating,
                          courseRating: t.courseRating,
                          // The par of the CARD, as the board works it (`scoredCardPar`), not the typed box.
                          par: parOfSet(t),
                        })
                      : "14"}
                  </td>
                  {canEdit && (
                    /**
                     * EDIT AND REMOVE, SIDE BY SIDE, WHICH IS WHAT THE NOTE
                     * BELOW ALREADY CLAIMED THEY WERE.
                     *
                     * They were two inline-flex buttons in a cell too narrow
                     * for both, so the browser did the only thing it could and
                     * broke the line. Remove sat under Edit, each row of the
                     * tee table stood 85px tall, and a course with six sets —
                     * an ordinary club — rendered a 510px column of stacked
                     * icons whose pairs did not line up with the ratings they
                     * belonged to.
                     *
                     * `whiteSpace: "nowrap"` is how the other five action
                     * cells in this app already say it: CourseLibrary,
                     * EventSwitcher, PlaySettings, RegistrationClient and
                     * RosterClient, the first of which sits directly above
                     * this table on the same screen and looked right while
                     * this looked broken. Six such cells, five guarded — so
                     * this was the instance, not the class.
                     *
                     * It belongs on the CELL rather than on a wrapper: the
                     * armed state of `ConfirmButton` replaces the icon with
                     * two labelled buttons and a note, and a wrapper would
                     * have to be told how to hold those too.
                     */
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button
                        type="button"
                        className="btn btn-icon"
                        title="Edit these tees"
                        disabled={pending}
                        onClick={() => open(t)}
                      >
                        <Icon name="pencil-simple" />
                      </button>
                      {/* Beside Edit, as two unlabelled icons. A tee set holds
                          the course rating and slope, which is what every
                          course handicap on it is calculated from.

                          The note says what `deleteTee` ACTUALLY does: a set
                          scores were played off is refused (`scoredOffTheSet`),
                          and so is a set a tournament plays from or is set to
                          play from (H13-12, `removalRefusalFor`), since every
                          link to it would empty itself and the round move to
                          the next set with nothing said. */}
                      <ConfirmButton
                        // Air between two 34px icons that otherwise butt
                        // together, the same 4-6px every other action cell
                        // puts between its controls.
                        style={{ marginLeft: 4 }}
                        title="Remove these tees"
                        confirmLabel="Remove them"
                        note={REMOVE_TEES_NOTE}
                        disabled={pending}
                        onConfirm={() => remove(t.id)}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* A set already stored with a rating far from its par. Said here and changed by nobody but the club:
          rounds have been priced off it. */}
      {tees.map((t) => {
        const note = teeNote(t, cardOfSet(t.pars));
        return (
          note && (
            <p key={t.id} data-tee-note={note.kind} style={{ fontSize: 13, margin: 0, color: "var(--color-warning)" }}>
              <Icon name="warning-circle" aria-hidden /> <strong>{t.name}:</strong> {note.words}
            </p>
          )
        );
      })}

      {unrated.length > 0 && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
          {unrated.map((t) => t.name).join(", ")} {unrated.length === 1 ? "has" : "have"} no rating
          yet, so anyone playing off {unrated.length === 1 ? "it" : "them"} is scored on their raw
          index.
        </p>
      )}

      {error && !(errorFromSave && editing && canEdit) && (
        <p className="form-error" role="alert" ref={bringIntoView}>
          {error}
        </p>
      )}
      {!editing && <SeenLine words={notice || null} />}

      {editing && canEdit && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            padding: 12,
            borderRadius: 10,
            border: "1px solid var(--color-divider)",
            background: "var(--color-bg)",
          }}
        >
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <div className="field" style={{ minWidth: 130 }}>
              <label htmlFor={`${uid}-name`}>Name</label>
              <input
                id={`${uid}-name`}
                className="input"
                value={draft.name}
                disabled={pending}
                placeholder="Blue"
                onChange={(e) => {
                  typedBoxes.current.add("name");
                  setDraft({ ...draft, name: e.target.value });
                }}
              />
            </div>
            <div className="field" style={{ width: 110 }}>
              <label htmlFor={`${uid}-for`}>Rated for</label>
              <select
                id={`${uid}-for`}
                className="input"
                value={draft.gender}
                disabled={pending}
                onChange={(e) => {
                  typedBoxes.current.add("gender");
                  setDraft({ ...draft, gender: e.target.value });
                }}
              >
                <option value="any">Anyone</option>
                <option value="men">Men</option>
                <option value="women">Women</option>
              </select>
            </div>
            <div className="field" style={{ width: 110 }}>
              <label htmlFor={`${uid}-rating`}>Course Rating</label>
              <input
                id={`${uid}-rating`}
                className="input"
                inputMode="decimal"
                value={draft.courseRating}
                disabled={pending}
                placeholder="71.5"
                onChange={(e) => {
                  typedBoxes.current.add("courseRating");
                  setDraft({ ...draft, courseRating: e.target.value });
                }}
              />
            </div>
            <div className="field" style={{ width: 100 }}>
              <label htmlFor={`${uid}-slope`}>Slope</label>
              <input
                id={`${uid}-slope`}
                className="input"
                inputMode="numeric"
                value={draft.slopeRating}
                disabled={pending}
                placeholder={String(STANDARD_SLOPE)}
                onChange={(e) => {
                  typedBoxes.current.add("slopeRating");
                  setDraft({ ...draft, slopeRating: e.target.value });
                }}
              />
            </div>
            {/* The par is added up from the card, so nobody is asked for a figure the card already says (F3).
                The box is for a course with no card yet. Words drafted for the UX Writer. */}
            {draftCard ? (
              <div className="field" style={{ minWidth: 90 }}>
                <span className="field-caption">Par</span>
                <span data-tee-par style={{ fontSize: 14, padding: "8px 0" }}>
                  {previewPar} <span className="text-muted">from the card</span>
                </span>
              </div>
            ) : (
              <div className="field" style={{ width: 80 }}>
                <label htmlFor={`${uid}-par`}>Par</label>
                <input
                  id={`${uid}-par`}
                  className="input"
                  inputMode="numeric"
                  value={draft.par}
                  disabled={pending}
                  onChange={(e) => {
                    typedBoxes.current.add("par");
                    setDraft({ ...draft, par: e.target.value });
                  }}
                />
              </div>
            )}
          </div>

          {/* Slope and rating are abstract numbers off the back of a card. This
              turns them into something an organizer can sanity-check. */}
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            {preview !== null ? (
              <>
                A <b style={{ color: "var(--color-text)" }}>14.0</b> index plays off{" "}
                <b style={{ color: "var(--color-text)" }}>{preview}</b> from these tees
                {preview !== 14 && ` — ${Math.abs(preview - 14)} ${preview > 14 ? "more" : "fewer"} than their index`}.
                Both numbers are on the back of the scorecard.
              </>
            ) : (
              "Leave the rating and slope blank if you don't have them — players will be scored on their raw index until you add them."
            )}
          </p>

          {draftQuestion && (
            <p role="status" data-tee-question style={{ fontSize: 13, margin: 0, color: "var(--color-warning)" }}>
              <Icon name="warning-circle" aria-hidden /> {draftQuestion}
            </p>
          )}

          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
              {pending ? "Saving…" : draftQuestion ? "They're right, save" : "Save tees"}
            </button>
            <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
          {/* Figures changed on another screen are information, never red or an alert (D19-UNTOUCHED-BOX, rule 6). */}
          {error && errorFromSave && saysChangedElsewhere(error) ? (
            <SeenLine words={error} />
          ) : error && errorFromSave ? (
            <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
              {error}
            </p>
          ) : null}
        </div>
      )}
    </div>
    </details>
  );
}

/**
 * WHAT THE "14.0 plays" COLUMN IS — said once, by whoever lists the courses.
 *
 * It used to sit under each course's own tee table. That reads correctly for
 * one course and badly for a club with several: `CourseLibrary` renders a
 * `TeeEditor` per course, so the demo club's three venues printed this same
 * paragraph three times down one screen, and a club with a dozen would print
 * a dozen. Measured on `/event`, 2026-09-13.
 *
 * The column heading is identical on every one of those tables, so one
 * explanation covers all of them — and the place that knows how many tables
 * there are is the list, not the table.
 *
 * Exported as a component rather than a string so the wording and its styling
 * travel together; a caller that renders the tables is the caller that should
 * render this, and there is exactly one.
 */
export function PlaysExplainer() {
  // The column named in a line, the working an ⓘ away (2026-10-05).
  return (
    <MoreInfo short={<><b>14.0 plays</b>: what a 14.0 index gets off each set.</>} style={{ marginTop: 10 }}>
      <b>14.0 plays</b> is the course handicap a 14.0 index gets off each set — worked out from
      that set&rsquo;s rating, slope and par, the par being added up from the card, as the board
      does. It is what the difference between two sets of tees
      actually costs a player.
    </MoreInfo>
  );
}
