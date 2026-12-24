"use client";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import { bringIntoView } from "@/lib/bring-into-view";
import { useClubDistanceWords } from "@/components/DistanceUnitProvider";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { nameMatchVenue } from "@/app/actions/courses";
import {
  matchCourse,
  needsNine,
  cardProblems,
  teeNote,
  teeProblems,
  exactCardClaim,
  defaultTeeFor,
  type TeeLike,
} from "@/lib/domain/venue";
import { venueAnswer } from "@/lib/domain/venue-answer";
import { parseCard } from "@/lib/domain/scorecard-parse";
import { scoredCardPar, teeCard } from "@/lib/domain/tee-par";
import { figureOr, readDecimal, readWhole } from "@/lib/domain/decimal-text";
import type { PickedCardNote } from "@/lib/domain/picked-card";
import { Icon } from "./Icon";
import Link from "@/components/RoomLink";

const BLANK = new Array(18).fill("");

/**
 * A LINE WITH A COURSE'S NAME IN IT WRAPS INSIDE ITS BOX (19 Dec). `.tag` and `.btn` keep their words on one line, and
 * a long course name then made this page wider than the phone, so it slid sideways under the thumb.
 */
const WRAPS = { whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: "100%", textAlign: "left" } as const;
const NAME_LINE = { ...WRAPS, alignSelf: "flex-start", borderRadius: "var(--radius-md)" } as const;
const NAME_BUTTON = { ...WRAPS, paddingTop: 6, paddingBottom: 6 } as const;

/**
 * How many of the club's courses to offer before asking somebody to narrow it.
 *
 * Six is about a league's rotation, which is the case this screen exists for.
 * A club that has imported a catalogue has hundreds, and a wall of them is a
 * worse answer than a text box — so the rest stay behind the filter, and the
 * count of them is shown rather than hidden.
 */
const SHORTLIST = 6;

export interface VenueCourse {
  id: string;
  name: string;
  city?: string;
  address?: string;
  /**
   * Whether the club's stored row actually HAS a card — pars and a stroke
   * index — or is a name somebody added and never filled in.
   *
   * The distinction is invisible without it, and this screen used to state
   * the opposite: `matchCourse` finding a stored row makes the screen say
   * "Using the club's saved card", which for one of these is a claim about a
   * card that does not exist. A round then scores against no pars and no
   * stroke index — to-par computed against nothing, handicap strokes with
   * nowhere to fall — which is the failure #195 was about, arrived at from
   * the other end.
   *
   * Optional so a caller that genuinely does not know says nothing rather
   * than asserting a card is there.
   */
  hasCard?: boolean;
  /**
   * The sets this course is played from, when the club already has them.
   *
   * A course the club has on file usually has its ratings on file too, and
   * asking somebody to retype "Blue, 119, 68.3" standing on the 18th green is
   * asking them to get it wrong. The free-text block below is for a course
   * nobody has entered — it is the last rung, not the first.
   */
  tees?: Array<TeeLike & { rated: boolean }>;
  /** The card's pars, empty where there is none: a set of tees typed here is judged against them. */
  pars?: readonly number[];
  /** What the course picker says about this card once it is chosen. */
  cardNote?: PickedCardNote | null;
}

/**
 * "Where did you play?" — asked at scoring time, in a tournament with no
 * fixed course.
 *
 * The order matters. The club's own courses are offered first, because after
 * a few weeks of a league most rounds are at a course somebody has already
 * entered, and picking one is a single tap. Only a genuinely new course asks
 * for a card, and then it asks for all of it: par and stroke index because
 * they decide net scores and where shots fall, and the tees because course
 * handicap is Index × Slope/113 + (CR − Par) and slope belongs to the tee,
 * not the course.
 *
 * Nothing here guesses. A course this club has never played has no card until
 * somebody types one, and a card that fails its own checks is refused rather
 * than stored — a wrong stroke index produces a wrong result that looks
 * entirely normal, which is worse than being asked for a card.
 */
export function VenuePrompt({
  matchId,
  holes,
  library,
  aName,
  bName,
  scored = false,
}: {
  matchId: string;
  /** 9 or 18 — decides whether which-nine has to be asked. */
  holes: number;
  library: VenueCourse[];
  aName: string;
  bName: string;
  /** The match already has a result: the course is only written down, so its tees are not asked (`nameWhereAResultWasPlayed`). */
  scored?: boolean;
}) {
  // A society is not a club, and this screen is the one a society lives on:
  // a different course every month. See OrgProfileProvider.
  const org = useOrgProfile();
  const fid = useId();
  const [typed, setTyped] = useState("");
  const [chosen, setChosen] = useState<VenueCourse | null>(null);
  const [nine, setNine] = useState<"full" | "front" | "back">(holes === 9 ? "front" : "full");
  const [city, setCity] = useState("");
  const [address, setAddress] = useState("");
  const [pastePar, setPastePar] = useState("");
  const [pasteSi, setPasteSi] = useState("");
  const [pasteYards, setPasteYards] = useState("");
  // A NEW venue is saved without a unit, which resolves to the club's — so it
  // is labelled in the club's unit, not the round's (this sits inside the
  // round's score entry). See DistanceUnitProvider.
  const distance = useClubDistanceWords();
  const [pars, setPars] = useState<string[]>(BLANK);
  const [yards, setYards] = useState<string[]>(BLANK);
  const [si, setSi] = useState<string[]>(BLANK);
  /**
   * The set chosen from the ones the club already has, or "" for "another
   * set", which reveals the free-text block.
   *
   * Defaulted in the effect below rather than here: `chosen` is not known at
   * mount, and an initial value computed from it would be stale the moment
   * somebody picks a different course.
   */
  const [teeId, setTeeId] = useState("");
  const [teeName, setTeeName] = useState("");
  const [cr, setCr] = useState("");
  const [slope, setSlope] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  // Live, so someone typing "Maketewah" sees the club already has it before
  // they start filling in a card by hand.
  const found = useMemo(() => (typed.trim() ? matchCourse(typed, library) : null), [typed, library]);

  /**
   * The sets belonging to whichever course is currently settled on.
   *
   * Browsed or typed — the two ways in have to offer the same tees, or the
   * control would appear and disappear depending on how the reader got to the
   * same course.
   */
  const settledCourse = chosen ?? (found?.kind === "exact" ? found.course : null);
  const knownTees = useMemo(() => settledCourse?.tees ?? [], [settledCourse]);

  /**
   * Default to the club's first set whenever the course changes.
   *
   * The same answer `teeForPlay` falls back to, so the control and the
   * scoring agree. Reset rather than kept: a tee id belongs to one course, and
   * carrying it across a course change would send a set that is not there —
   * which the action refuses, correctly, on a screen that looked answered.
   *
   * The SAME course drawn again (any save refreshes the page, and its list of courses is a new one) keeps the set chosen:
   * it went back to the default in front of somebody about to press "Use this course" (19 Dec 2026).
   */
  const teesOf = useRef<string | null>(null);
  useEffect(() => {
    const sameCourse = teesOf.current === (settledCourse?.id ?? null);
    teesOf.current = settledCourse?.id ?? null;
    // `defaultTeeFor`, not `knownTees[0]` — the domain's answer to "which set
    // when nobody chose", which prefers a RATED one. An unrated set produces
    // no course-handicap conversion at all, so defaulting to it would quietly
    // offer the reader the one choice that scores nothing. It is also exactly
    // what `teeForPlay` falls back to, so the control and the scoring agree.
    const usual = defaultTeeFor(settledCourse?.id ?? null, knownTees)?.id ?? "";
    setTeeId((was) => (sameCourse && (was === "" || knownTees.some((t) => t.id === was)) ? was : usual));
  }, [knownTees, settledCourse]);
  const isNew = found?.kind === "new";
  /** Whether the screen may claim a saved card. See `exactCardClaim`. */
  const claim = exactCardClaim(found);

  /**
   * The club's own courses, BROWSABLE rather than guessable.
   *
   * The note at the top of this file has always said the club's courses are
   * "offered first" and that picking one is "a single tap". They were not, and
   * it was not: `library` reached exactly one expression — `matchCourse(typed,
   * library)` — which needs something typed before it can match anything. On
   * an empty field `found` is null, so the screen was a bare text box reading
   * "Start typing — e.g. Maketewah" and nothing else. A scorer had to remember
   * and correctly spell a course the club had already stored, or type a card
   * for it by hand a second time.
   *
   * Its sibling had this right all along: the round's venue picker uses
   * `CoursePicker`, which lists the library in a select. Two screens asking
   * the same question, one of which could answer it.
   *
   * Filtered by what has been typed so the field still narrows, and capped so
   * a club with a large catalogue gets a shortlist rather than a wall — the
   * count of the rest is shown so nobody assumes the list is everything.
   */
  const shortlist = useMemo(() => {
    const q = typed.trim().toLowerCase();
    const rows = q
      ? library.filter((c) => `${c.name} ${c.city ?? ""}`.toLowerCase().includes(q))
      : library;
    return { rows: rows.slice(0, SHORTLIST), more: Math.max(0, rows.length - SHORTLIST) };
  }, [typed, library]);

  /**
   * Not shown once the question is answered.
   *
   * `exact` already says "using the club's saved card"; `suggest` already
   * lists its own candidates and asks which one is meant. Repeating the
   * library under either would be a second list disagreeing with the first.
   */
  const browsing = !chosen && found?.kind !== "exact" && found?.kind !== "suggest";

  /**
   * A course the club HAS, without a card.
   *
   * The card grid used to be gated on `isNew` alone, so this row could be
   * settled on and never asked for one — and the action would then pin the
   * match to a course with no pars and no stroke index. Asked for here, and
   * stored on the row the club already has rather than a duplicate.
   */
  const settled = chosen ?? (found?.kind === "exact" ? found.course : null);
  const needsCard = settled?.hasCard === false;

  // The one reading of a typed whole number (`readWhole`): a typo is not the
  // digits it happens to start with, and the card's rules refuse the hole.
  const nums = (xs: string[]) => xs.map((v) => figureOr(readWhole(v), 0));
  // The card the tees are played on: the one typed here, or the one the club has. Null until it reads.
  const card = teeCard(null, isNew || needsCard ? nums(pars) : library.find((c) => c.id === settled?.id)?.pars);

  const applyPaste = () => {
    const r = parseCard({ pars: pastePar, strokeIndex: pasteSi, yards: pasteYards || undefined });
    // Fill in whatever was read even when it isn't clean — seeing 16 of 18
    // holes land and two sit wrong is far easier to correct than an error
    // over an empty grid. The card still can't be saved until it passes.
    setPars(r.pars.map(String));
    setSi(r.strokeIndex.map(String));
    if (r.yards.length) setYards(r.yards.map(String));
    setError(r.ok ? "" : (r.problems[0]?.message ?? "That card didn't read cleanly."));
  };

  // S5: the same warning the tee editor gives, beside the figures and before the press. It stops nothing.
  const typedNote = teeId ? null : teeNote({ name: teeName, courseRating: figureOr(readDecimal(cr), 0), slopeRating: figureOr(readWhole(slope), 0), par: 0 }, card);

  const submit = () => {
    setError("");
    /**
     * A set the club already has wins over anything typed below, because the
     * typed block is hidden while one is chosen — reading both would let a
     * stale value from a course the reader has since changed away from travel
     * with the answer.
     */
    const typedTee = !scored && !teeId && (teeName.trim() || cr || slope);
    // A TYPO IN A RATING IS SAID, NOT READ. `parseFloat("7l.3")` is 7 and
    // `parseInt("13O")` is 13: each was sent on as the figure, and the rule that
    // refused it then described a number nobody had typed.
    const [rating, slopeRead] = [readDecimal(cr), readWhole(slope)];
    if (typedTee) {
      if (rating.kind === "unreadable") return setError("Course Rating: type a number like 71.3, or leave it empty.");
      if (slopeRead.kind === "unreadable") return setError("Slope: type a whole number like 129, or leave it empty.");
    }
    const tee = typedTee
      ? {
          name: teeName,
          courseRating: figureOr(rating, 0),
          slopeRating: figureOr(slopeRead, 0),
        }
      : undefined;
    // `needsCard` too: a course the club already has, without one, is settled
    // on without ever being new — and the action refuses it rather than
    // pinning the match to a course that cannot score.
    if (isNew || needsCard || (!chosen && found?.kind !== "exact")) {
      const problems = cardProblems({ pars: nums(pars), strokeIndex: nums(si) }, 18);
      if (problems.length) return setError(problems[0]);
    }
    // After the card: the set's par is the card's, so there is nothing to judge it by until the card reads.
    if (tee && card) {
      const t = teeProblems({ ...tee, par: scoredCardPar(card, { par: 0 }) });
      if (t.length) return setError(t[0]);
    }
    const courseId = chosen?.id ?? (found?.kind === "exact" ? found.course.id : undefined);
    startTransition(async () => {
      const r = await nameMatchVenue(
        matchId,
        // One builder (S1): the set picked from the course's own tees travels with the answer.
        venueAnswer({
          courseId,
          needsCard,
          typed,
          city,
          address,
          pars: nums(pars),
          yards: nums(yards),
          strokeIndex: nums(si),
          teeId: scored ? "" : teeId,
          tee,
          nine,
        }),
      );
      if (!r.ok) setError(r.error ?? "Couldn't save that.");
    });
  };

  const grid = (label: string, vals: string[], set: (v: string[]) => void, hint: string) => (
    <div style={{ marginTop: 10 }}>
      <span id={`${fid}-grid-${label.replace(/\s+/g, "-")}`} style={{ fontSize: 13, fontWeight: 600 }}>
        {label} <span className="text-muted" style={{ fontWeight: 400 }}>{hint}</span>
      </span>
      <div
        role="group"
        aria-labelledby={`${fid}-grid-${label.replace(/\s+/g, "-")}`}
        style={{ display: "grid", gridTemplateColumns: "repeat(9, 1fr)", gap: 4, marginTop: 4 }}
      >
        {vals.map((v, i) => (
          <input
            key={i}
            className="input"
            style={{ padding: "6px 2px", textAlign: "center", fontSize: 13 }}
            value={v}
            inputMode="numeric"
            aria-label={`${label} hole ${i + 1}`}
            onChange={(e) => {
              const next = [...vals];
              next[i] = e.target.value.replace(/\D/g, "");
              set(next);
            }}
          />
        ))}
      </div>
    </div>
  );

  return (
    <div className="card elev-sm" style={{ gap: 10 }}>
      <div>
        <span className="card-kicker">Where was this played?</span>
        <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.5 }}>
          {scored
            ? `${aName} v ${bName} was scored with no course named. Name it here: the strokes and the result stay as they are.`
            : `${aName} v ${bName} — this tournament has no fixed course, so the card can’t be scored until we know the venue.`}
        </p>
      </div>

      <div className="field">
        <label htmlFor={`${fid}-course`}>Golf course</label>
        <input
          id={`${fid}-course`}
          className="input"
          value={typed}
          onChange={(e) => { setTyped(e.target.value); setChosen(null); }}
          placeholder="Start typing — e.g. Maketewah"
          autoFocus={!scored}
        />
      </div>

      {/* The club's own courses, there to be tapped. See `shortlist`: this is
          the "offered first" the note at the top of this file has always
          claimed and never did. */}
      {browsing && shortlist.rows.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="text-muted" style={{ fontSize: 13 }}>
            {typed.trim() ? "Courses matching that" : `Courses this ${org.noun} has played`} — one tap uses
            its saved card.
          </span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {shortlist.rows.map((c) => (
              <button
                key={c.id}
                type="button"
                className="btn btn-secondary touch-target"
                style={{ ...NAME_BUTTON, fontSize: 13 }}
                // Sets BOTH: `chosen` is what `submit` reads for the id, and
                // the text field follows so the screen does not go on saying
                // "start typing" under a course that has been picked.
                onClick={() => {
                  setChosen(c);
                  setTyped(c.name);
                }}
              >
                <span style={{ minWidth: 0 }}>
                {c.name}
                {c.city ? <span className="text-muted"> · {c.city}</span> : null}
                {/* Said plainly, because "one tap uses its saved card" is not
                    true of a row somebody added and never filled in. */}
                {c.hasCard === false ? (
                  <span className="text-muted"> · needs its card</span>
                ) : null}
                </span>
              </button>
            ))}
          </div>
          {shortlist.more > 0 && (
            <span className="text-muted" style={{ fontSize: 13 }}>
              {shortlist.more} more — type to narrow the list.
            </span>
          )}
        </div>
      )}

      {/* The club already has it: one tap, real card, nothing to type. */}
      {claim === "has-card" && found?.kind === "exact" && (
        <div className="tag tag-accent-2" style={NAME_LINE}>
          <Icon name="check-circle" />
          <span style={{ minWidth: 0 }}>Using the {org.noun}&rsquo;s saved card for {found.course.name}</span>
        </div>
      )}

      {/* The row exists; the card does not. Claiming a saved card here is the
          one thing this screen must not do — the round would score against no
          pars and no stroke index, and every total would look ordinary. */}
      {claim === "no-card" && found?.kind === "exact" && (
        <div className="tag tag-neutral" style={NAME_LINE}>
          <Icon name="warning-circle" />
          <span style={{ minWidth: 0 }}>
            {found.course.name} is in the library with no card yet — add it on the course, under{" "}
            <Link href="/organization">its settings</Link>, so every later round here has it.
          </span>
        </div>
      )}

      {found?.kind === "suggest" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="text-muted" style={{ fontSize: 13 }}>
            Did you mean one of these? Picking the right one matters — the stroke
            index decides where handicap strokes fall.
          </span>
          {found.candidates.map((c) => (
            <button
              key={c.id}
              type="button"
              className={chosen?.id === c.id ? "btn btn-primary" : "btn btn-secondary"}
              style={{ ...NAME_BUTTON, alignSelf: "flex-start" }}
              onClick={() => setChosen(c)}
            >
              {c.name}{c.city ? ` — ${c.city}` : ""}
            </button>
          ))}
        </div>
      )}

      {(isNew || needsCard) && (
        <>
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            {needsCard
              ? `${settled?.name} is in the ${org.noun}'s library with no card yet — add it once and every later round there has it.`
              : `New to this ${org.noun} — add its card once and every later round here has it.`}
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div className="field">
              <label htmlFor={`${fid}-city`}>City</label>
              <input id={`${fid}-city`} className="input" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Cincinnati, OH" />
            </div>
            <div className="field">
              <label htmlFor={`${fid}-address`}>Address</label>
              <input id={`${fid}-address`} className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="5401 Kennedy Ave" />
            </div>
          </div>

          {/* Row at a time, because that is how a card is laid out and how it
              comes off a club website or a photo someone is reading from. */}
          <div className="field" role="group" aria-labelledby={`${fid}-paste`}>
            <span className="field-caption" id={`${fid}-paste`}>Paste the card, a row at a time</span>
            <input className="input" value={pastePar} onChange={(e) => setPastePar(e.target.value)} placeholder="Par   4 5 3 4 4 4 3 4 5  36  …" />
            <input className="input" style={{ marginTop: 6 }} value={pasteSi} onChange={(e) => setPasteSi(e.target.value)} placeholder="S.I.  7 3 11 1 15 5 17 9 13 …" />
            <input className="input" style={{ marginTop: 6 }} value={pasteYards} onChange={(e) => setPasteYards(e.target.value)} placeholder={`${distance.row} (optional)`} />
            <button type="button" className="btn btn-secondary" style={{ alignSelf: "flex-start", marginTop: 6 }} onClick={applyPaste}>
              <Icon name="clipboard" /> Read these rows
            </button>
            <span className="text-muted" style={{ fontSize: 13, marginTop: 4 }}>
              Out, In and Total columns are ignored, so a row copied straight
              off a card or a course website works.
            </span>
          </div>

          {grid("Par", pars, setPars, "front nine, then back")}
          {grid("Stroke index", si, setSi, "1–18, each once")}
          {grid(distance.row, yards, setYards, "optional")}
        </>
      )}

      {/* Asked whichever way the course arrived — a saved course may not have
          the tees this pair actually played off. */}
      {!scored && (isNew || chosen || found?.kind === "exact") && (
        <div style={{ marginTop: 6 }}>
          <span className="card-kicker">Tees played</span>
          <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 6px", lineHeight: 1.5 }}>
            Course handicap is Index × Slope ÷ 113 + (Rating − Par), so the tees
            decide how many shots change hands. Rating and slope are printed on the card; the
            par is added up from its holes.
          </p>
          {/* PICK A SET THE CLUB ALREADY HAS, before offering to type one.
              Asking somebody to retype "Blue, 119, 68.3" standing on the 18th
              green is asking them to get it wrong, and a mistyped slope is a
              wrong Course Handicap that looks entirely normal. The free-text
              block below stays for a course nobody has entered — the last
              rung, not the first.

              Defaulted to the first set rather than left blank: an unanswered
              tee is the state this whole change exists to remove, and the
              first by position is the same answer `teeForPlay` falls back to,
              so the control agrees with the scoring rather than offering a
              different silence. */}
          {knownTees.length > 0 && (
            <div className="field" style={{ marginBottom: 8 }}>
              <label htmlFor="venue-tee">This course&rsquo;s tees</label>
              <select
                id="venue-tee"
                className="input"
                value={teeId}
                onChange={(e) => setTeeId(e.target.value)}
                style={{ maxWidth: 320 }}
              >
                {knownTees.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.rated ? "" : " — unrated"}
                  </option>
                ))}
                {/* Named, not blank. A set the club has not entered is a real
                    answer here and the reader has to be able to say so. */}
                <option value="">Another set — enter it below</option>
              </select>
            </div>
          )}
          {/* Not drawn while a set the club has is chosen. It carried `hidden` and an inline `display: grid`, and the
              inline style won, so the boxes always showed. What is half typed is kept above, and is there again. */}
          {!(knownTees.length > 0 && teeId !== "") && (
          <div style={{ display: "grid", gridTemplateColumns: "1.4fr 1fr 1fr", gap: 8 }}>
            <div className="field">
              <label htmlFor={`${fid}-tee-name`}>Tees</label>
              <input id={`${fid}-tee-name`} className="input" value={teeName} onChange={(e) => setTeeName(e.target.value)} placeholder="Blue" />
            </div>
            <div className="field">
              <label htmlFor={`${fid}-tee-rating`}>Rating</label>
              <input id={`${fid}-tee-rating`} className="input" value={cr} onChange={(e) => setCr(e.target.value)} placeholder="72.4" inputMode="decimal" />
            </div>
            <div className="field">
              <label htmlFor={`${fid}-tee-slope`}>Slope</label>
              <input id={`${fid}-tee-slope`} className="input" value={slope} onChange={(e) => setSlope(e.target.value)} placeholder="133" inputMode="numeric" />
            </div>
          </div>
          )}
        </div>
      )}

      {typedNote?.kind === "questioned" && (
        <p role="status" data-tee-question style={{ fontSize: 13, margin: 0, color: "var(--color-warning)" }}>
          <Icon name="warning-circle" aria-hidden /> {typedNote.words}
        </p>
      )}

      {needsNine(holes, null) && (
        <div className="field">
          <span className="field-caption" id={`${fid}-nine`}>Which nine?</span>
          <div className="seg" role="radiogroup" aria-labelledby={`${fid}-nine`} style={{ alignSelf: "flex-start" }}>
            {(["front", "back"] as const).map((n) => (
              <label key={n} className="seg-opt">
                <input type="radio" name="which-nine" checked={nine === n} onChange={() => setNine(n)} />
                {n === "front" ? "Front (1–9)" : "Back (10–18)"}
              </label>
            ))}
          </div>
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            The two halves have different pars and a different stroke index, so
            this decides which holes the shots fall on.
          </p>
        </div>
      )}

      {/* An alert, brought into view: it sits above "Use this course", so a press with the
          button at the top of the screen drew it just out of sight (round G247-1, "These pars
          are in sorted order …", 2026-10-21). */}
      {error && (
        <div role="alert" ref={bringIntoView} style={{ fontSize: 13, color: "var(--color-danger)", fontWeight: 500 }}>
          <Icon name="warning-circle" /> {error}
        </div>
      )}

      <button
        type="button"
        className="btn btn-primary"
        style={{ alignSelf: "flex-start" }}
        disabled={pending || !typed.trim()}
        onClick={submit}
      >
        {pending ? "Saving…" : "Use this course"} <Icon name="arrow-right" />
      </button>
    </div>
  );
}
