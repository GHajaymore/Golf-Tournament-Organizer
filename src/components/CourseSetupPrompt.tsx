"use client";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import { useClubDistanceWords } from "@/components/DistanceUnitProvider";
import { useId, useState, useTransition } from "react";
import { saveCustomCourse } from "@/app/actions/tournament";
import { parseCard, assignCardRows } from "@/lib/domain/scorecard-parse";
import { cardBoxes } from "@/lib/domain/club-course-card";
import { needsStrokeIndex } from "@/lib/domain/card-trust";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { pasteSummary } from "@/lib/domain/card-paste";
import { CourseSearch } from "@/components/CourseSearch";
import { Icon } from "./Icon";

const BLANK_18 = new Array(18).fill("");

/**
 * The course card editor — par, yardage and stroke index, hole by hole.
 *
 * Two framings, one form. On Score entry it appears as a blocker when the
 * scoring genuinely can't proceed without the data. On Event setup it is just
 * an available section: a tournament may not *need* course data to score
 * (gross match play doesn't) and still want it, because printed scorecards
 * carry the course name, par, yardage and stroke index alongside the club's
 * logo. Setting a course is always allowed; it is only sometimes required.
 */
export function CourseSetupPrompt({
  eventCourse,
  eventCity,
  isStaff,
  isAdmin = false,
  blocking = true,
  saved = [],
}: {
  eventCourse: string;
  eventCity: string;
  isStaff: boolean;
  /**
   * Whether the course DIRECTORY may be searched — organizer only, because
   * `searchCourseDirectory` spends the app's shared lookup allowance and is
   * guarded for exactly that. Staff still get the paste-or-type card, which
   * `saveCustomCourse` allows them; an assistant was shown a search box that
   * failed whenever the stored catalogue had no match.
   */
  isAdmin?: boolean;
  /** Courses the club has already saved. Picking one is the fast path, and
   *  this screen used to ignore them entirely — asking an organizer to paste
   *  a card the app was already holding. */
  saved?: Array<{ id: string; name: string; city: string; pars: number[]; yards: number[]; strokeIndex: number[] }>;
  /** True on Score entry, where scoring is waiting on this. False on Event
   *  setup, where it's an optional detail the organizer may fill in. */
  blocking?: boolean;
}) {
  // A society is not a club, and this screen says so. See OrgProfileProvider.
  const org = useOrgProfile();
  const fid = useId();
  // A NEW course is saved without a unit, which resolves to the club's — so
  // its boxes are labelled in the club's unit. See DistanceUnitProvider.
  const distance = useClubDistanceWords();
  const [name, setName] = useState(eventCourse);
  const [city, setCity] = useState(eventCity);
  const [pasteText, setPasteText] = useState("");
  const [pasteProblems, setPasteProblems] = useState<string[]>([]);
  /** What the last paste read, in words. Empty before anything is pasted. */
  const [pasteSummaryText, setPasteSummaryText] = useState("");
  /** A saved course whose card has a gap: the boxes are unfolded, because the next thing to do is in them. */
  const [needsTyping, setNeedsTyping] = useState(false);
  const [pars, setPars] = useState<string[]>(BLANK_18);
  const [yards, setYards] = useState<string[]>(BLANK_18);
  const [strokeIndex, setStrokeIndex] = useState<string[]>(BLANK_18);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  /**
   * Fill the card from three rows pasted off the club's website.
   *
   * This replaced a preset dropdown of invented courses. Those were removed
   * for being fiction that scored real tournaments, which left this screen
   * offering a menu with nothing in it and 54 boxes to type by hand — the
   * reason score entry became unreachable for any event without a course.
   */
  const applyPaste = (text: string) => {
    // Which row is which comes from what the rows CALL themselves, so pasting
    // the whole table works and the "Hole 1 2 3 …" header is dropped rather
    // than read as the pars.
    const rows = assignCardRows(text);
    const rowCount = [rows.pars, rows.strokeIndex, rows.yards].filter(Boolean).length;
    // A short paste used to return here having written nothing and said
    // nothing, so somebody pasting only the par row watched the screen not
    // react. It still writes nothing — there is nothing to write — but it now
    // says which rows it wanted.
    if (!rows.pars || !rows.strokeIndex) {
      setPasteSummaryText(pasteSummary({ rowCount, pars: 0, strokeIndex: 0, yards: 0, problems: 0 }));
      return;
    }
    const card = parseCard(rows);
    if (card.pars.length) setPars(card.pars.map(String));
    if (card.strokeIndex.length) setStrokeIndex(card.strokeIndex.map(String));
    if (card.yards.length) setYards(card.yards.map(String));
    setPasteProblems(card.problems.map((pr) => pr.message));
    // What it read, in words. The boxes this fills live inside a `<details>`
    // that only opens when the paste went WRONG, so the case where everything
    // worked was the case with no evidence at all.
    setPasteSummaryText(
      pasteSummary({
        rowCount,
        pars: card.pars.length,
        strokeIndex: card.strokeIndex.length,
        yards: card.yards.length,
        problems: card.problems.length,
      }),
    );
  };

  const setCell = (arr: string[], setArr: (v: string[]) => void, i: number, v: string) => {
    const next = [...arr];
    next[i] = v;
    setArr(next);
  };

  const save = () => {
    setError("");
    if (!name.trim()) return setError("Enter the course name.");
    // The one reading of a typed whole number (`readWhole`). An empty box or a
    // typo is "no number", which the three rules below each refuse by name;
    // `parseInt("4x")` was a par of 4.
    const whole = (v: string) => figureOr(readWhole(v), Number.NaN);
    const parNums = pars.map(whole);
    // A length is optional, as on every other card: nothing is scored off it, and a blank is stored as none.
    const yardNums = yards.map((v) => (v.trim() ? whole(v) : 0));
    const siNums = strokeIndex.map(whole);
    if (parNums.some((n) => !Number.isFinite(n) || n < 3 || n > 6)) return setError("Every hole needs a par between 3 and 6.");
    if (yardNums.some((n) => !Number.isFinite(n) || n < 0)) return setError(`A length in ${distance.noun} is a whole number like 400, or leave it empty.`);
    const siSet = new Set(siNums);
    if (siNums.some((n) => !Number.isFinite(n) || n < 1 || n > 18) || siSet.size !== 18) {
      return setError("Stroke index must use each number 1–18 exactly once.");
    }
    /**
     * The server's answer is shown, not discarded.
     *
     * This was `void saveCustomCourse(...)`, which was harmless while the
     * action could not refuse anything. It can now — a card whose pars are in
     * sorted order or add up to a total no course plays is turned away — and a
     * refusal nobody sees is not a refusal: the screen would have closed on a
     * save that never happened.
     *
     * The checks above stay. They are the same rules said instantly, next to
     * the boxes; this is the backstop that a caller cannot skip, because a
     * "use server" export is a public endpoint whatever the screen does.
     */
    startTransition(async () => {
      const res = await saveCustomCourse(name.trim(), city.trim(), parNums, yardNums, siNums);
      if (!res.ok) setError(res.error ?? "That card doesn't look right yet.");
    });
  };

  if (!isStaff) {
    return (
      <div className="card elev-sm">
        <span className="card-title">Course not set up yet</span>
        <p className="text-muted" style={{ fontSize: 13 }}>
          An organizer needs to add this course's hole-by-hole details (par, yardage, handicap index) before scores can be entered.
        </p>
      </div>
    );
  }

  const applySaved = (c: (typeof saved)[number]) => {
    setName(c.name);
    setCity(c.city);
    // What the club stored, and an empty box for what it has not: never hole order for a missing index (S2b).
    setPars(cardBoxes(c.pars, 18));
    setYards(cardBoxes(c.yards, 18));
    setStrokeIndex(cardBoxes(c.strokeIndex, 18));
    setPasteProblems([]);
    // The paste summary describes a paste, and this is not one. Left behind it
    // would sit under the boxes saying "Read 18 pars" about a card the reader
    // has just replaced with a different course's.
    setPasteSummaryText(
      c.pars.length === 0
        ? `${c.name} has no card saved yet. Paste it above or type it below.`
        : needsStrokeIndex(c.strokeIndex)
          ? `Filled the pars from ${c.name}. It has no stroke index yet: type it from the club's scorecard.`
          : `Filled from ${c.name}.`,
    );
    setNeedsTyping(c.pars.length === 0 || needsStrokeIndex(c.strokeIndex));
  };

  const paste = (
    <div className="field" style={{ flexBasis: "100%" }}>
      <label htmlFor={`${fid}-paste`}>
        Paste the card <span className="text-muted">— the whole table is fine; rows are read by their labels</span>
      </label>
      <textarea
        id={`${fid}-paste`}
        className="input"
        rows={3}
        value={pasteText}
        onChange={(e) => {
          setPasteText(e.target.value);
          applyPaste(e.target.value);
        }}
        placeholder={"4 5 3 4 4 4 3 4 5 36 4 4 3 4 5 4 3 4 4 35 71\n7 3 11 1 15 5 17 9 13 8 4 12 2 16 6 18 10 14"}
        style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 13, minHeight: 66 }}
      />
      {/* "Open it to check", because the card below is FOLDED unless the paste
          went wrong. The old wording promised "the boxes below fill in as you
          paste" and they do — out of sight, which is not what a reader
          understands by that. */}
      <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.45 }}>
        Copy the rows straight off the course&rsquo;s website — totals and labels are stripped
        automatically, and the card below fills in. Open it to check.
      </p>
      {pasteSummaryText && (
        <p style={{ fontSize: 13, margin: "4px 0 0", color: "var(--color-accent-2-200)" }}>
          <Icon name="check-circle" /> {pasteSummaryText}
        </p>
      )}
      {pasteProblems.map((m, i) => (
        <p key={i} style={{ fontSize: 13, margin: "3px 0 0", color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {m}
        </p>
      ))}
    </div>
  );

  return (
    <div className="card elev-sm">
      <span className="card-title">{blocking ? "Set up this course" : "Course card"}</span>
      <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 14px" }}>
        {blocking ? (
          <>
            {eventCourse ? (
              <>
                {"“"}{eventCourse}{"”"} isn&rsquo;t one of the built-in courses, so there&rsquo;s no real par,
                yardage, or handicap data for it yet
              </>
            ) : (
              // No course named at all. It said "“This event” isn't one of the
              // built-in courses", quoting a placeholder as if it were a name.
              <>No course has been set yet, so there&rsquo;s no par, yardage, or handicap data to score against</>
            )}{" "}
            — scoring (net, Stableford, tiebreakers) needs that before you can enter results. Find the course
            below, paste its card off the course&rsquo;s website, or fill it in by hand.
          </>
        ) : (
          <>
            Par, yardage and stroke index for {"“"}{eventCourse || "this event"}{"”"}. Gross match play doesn&rsquo;t
            need this to score, but printed scorecards do — they carry the course details alongside
            your {org.noun}&rsquo;s logo. Paste the card off the course&rsquo;s website, or fill it
            in by hand.
          </>
        )}
      </p>

      {/* Above the club's own list, because that is the order the work happens
          in: find the course, it joins the library, then pick it. The paths run
          fastest-first — look it up, pick one you already have, paste the card,
          type it — and the slow ones stay first-class, because the directory is
          US-only and a club it has never heard of must not be stuck.

          Only where this screen is the whole story. On Score entry it is:
          scoring is blocked and there is no course library on the page. On
          Event setup the library sits above with its own lookup, and two
          identical search boxes on one screen is not two ways in, it is one
          thing rendered twice. */}
      {isAdmin && blocking && <CourseSearch />}

      {saved.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <span id={`${fid}-saved`} style={{ display: "block", marginBottom: 6 }}>Your {org.noun}&rsquo;s courses</span>
          <div role="group" aria-labelledby={`${fid}-saved`} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {saved.map((c) => (
              <button
                key={c.id}
                type="button"
                className="btn btn-secondary"
                onClick={() => applySaved(c)}
                // A long course name wraps inside its button: `.btn` keeps its words on one line, and the page then slid sideways on a phone.
                style={{ fontSize: 13, whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: "100%", textAlign: "left", paddingTop: 6, paddingBottom: 6 }}
              >
                <Icon name="flag-pennant" /> {c.name}
                {c.city && <span className="text-muted" style={{ marginLeft: 5 }}>{c.city}</span>}
              </button>
            ))}
          </div>
          <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
            Pick one to fill the card below — a course you just looked up appears here too.
          </p>
        </div>
      )}

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 14 }}>
        <div className="field" style={{ minWidth: 220, flex: 1 }}>
          <label htmlFor={`${fid}-name`}>Course name</label>
          <input id={`${fid}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pinehurst No. 2" />
        </div>
        <div className="field" style={{ minWidth: 180, flex: 1 }}>
          <label htmlFor={`${fid}-city`}>City</label>
          <input id={`${fid}-city`} className="input" value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Pinehurst, NC" />
        </div>
        {paste}
      </div>

      {/* Two rows of nine, the way a card is actually printed. One scrolling
          row of eighteen put 54 identical boxes behind a horizontal scrollbar,
          which is both unreadable and the least-used path on the screen. */}
      {/* Open on its own when a paste went wrong.
          The line above promises "the boxes below fill in as you paste", and
          they were folded away — so the one moment a reader needs to SEE what
          the paste produced, in order to correct it, was the one moment it was
          hidden. A problem is not something to make somebody go looking for
          the evidence of. `open` is uncontrolled after the first render, so a
          reader can still fold it away again. */}
      <details open={pasteProblems.length > 0 || needsTyping}>
        <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600, marginBottom: 10 }}>
          {pasteProblems.length > 0 ? "Check the card below" : "Or type the card in by hand"}
        </summary>
        {/* Each nine gets its own scroller.
            `width: 100%` sounds like it bounds the table and does not: a table's
            intrinsic minimum is the sum of what its cells need, and ten columns
            of number inputs need about 418px. On a 375px phone the row simply
            ran past the edge — and because no ancestor scrolled, the last holes
            were not merely awkward to reach, they were unreachable. Nobody could
            type a score into the 8th or 9th.
            The overflow lives on a wrapper rather than the table so the header
            row scrolls with its own columns. */}
        {[0, 9].map((offset) => (
          <div key={offset} style={{ overflowX: "auto", marginBottom: 10 }}>
            <table className="sc" style={{ width: "100%", minWidth: 430 }}>
              <thead>
                <tr>
                  <th>{offset === 0 ? "Front" : "Back"}</th>
                  {Array.from({ length: 9 }, (_, i) => (
                    <th key={i}>{offset + i + 1}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["Par", pars, setPars, "4"],
                    [distance.row, yards, setYards, "400"],
                    ["S.I.", strokeIndex, setStrokeIndex, String(offset + 1)],
                  ] as const
                ).map(([label, values, setter, hint]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    {Array.from({ length: 9 }, (_, i) => {
                      const idx = offset + i;
                      return (
                        <td key={idx} style={{ padding: 2 }}>
                          <input
                            className="input sc-score"
                            inputMode="numeric"
                            value={values[idx] ?? ""}
                            placeholder={hint}
                            aria-label={`${label}, hole ${idx + 1}`}
                            onChange={(e) => setCell(values, setter, idx, e.target.value)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </details>


      {error && (
        <p style={{ fontSize: 13, margin: "10px 0 0", color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
      <button type="button" className="btn btn-primary" disabled={pending} onClick={save} style={{ marginTop: 14 }}>
        <Icon name="check" /> {pending ? "Saving…" : "Save course & start scoring"}
      </button>
    </div>
  );
}
