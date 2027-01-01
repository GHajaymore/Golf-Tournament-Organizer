"use client";
import Link from "@/components/RoomLink";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setStageCourse } from "@/app/actions/courses";
import { CoursePicker } from "@/components/CoursePicker";
import { defaultTeeFor, type TeeLike } from "@/lib/domain/venue";
import type { PickedCardNote } from "@/lib/domain/picked-card";
import { Icon } from "./Icon";

/**
 * Which course this round is scored against — stated where the scores go in.
 *
 * Two different jobs, kept apart deliberately.
 *
 * CHOOSING the venue is a scoring decision and belongs here: the round is
 * about to be entered, and picking the wrong card is how a net score comes out
 * against holes nobody played. So the picker lives on this screen.
 *
 * ENTERING or CORRECTING a card is not. There is exactly one card editor in
 * this app — the course library — and this links to it rather than growing a
 * second one. A card pasted here and a card typed there would be two writers
 * of the same eighteen numbers, and the first time they disagreed the round
 * would be scored against whichever screen happened to save last. The event
 * used to carry its own card for exactly this reason and it was silently
 * ignored; that is the mistake this avoids repeating, not one to repeat here.
 *
 * So: say what the round is scored against, make the card checkable, and hand
 * over to the one place that edits it.
 */
/**
 * What the "inherit" tee option says. A casual round has no tournament to
 * inherit from — it was walked on a 393px phone reading "Blue (the
 * tournament's)" on a two-ball — so there it names the set it was set up with.
 */
export function inheritedLabel(name: string, casual: boolean): string {
  if (casual) return name ? `${name} (as set up)` : "As set up";
  return name ? `${name} (the tournament's)` : "The tournament's";
}

export function RoundVenue({
  stageId,
  courseId,
  venues,
  library = [],
  venue,
  teeId = "",
  inheritedTeeName,
  canEdit,
  informed = false,
  canSearchDirectory = true,
  casual = false,
  teesDoor,
  pickersHere = true,
  courseOwed = false,
}: {
  stageId: string;
  /**
   * WHY THIS ROUND'S COURSE AND TEES CANNOT CHANGE NOW, or null where they can
   * — the rounds rule's own sentence for this round (`roundRefusals`, the map
   * `setStageCourse` reads its refusal out of): its handicaps were frozen off
   * its tees at its first card, or the tournament is completed. REQUIRED, so a
   * caller cannot forget it and offer a choice the action then refuses (round
   * G594-1, 10 Nov: Tees offered on a scored medal, every pick refused).
   */
  teesDoor: string | null;
  /** False on the redesigned Score entry for a fixed course (`scoreEntryAsksWhere`): the "Played at" picker is not drawn there (the round's Tees stay: they can still be set here until a card is in). Optional in the type because the old render tests build this without it and may not be edited. */
  pickersHere?: boolean;
  /**
   * The round is owed its course (`courseOwedFact`, 23 Dec 2026): the tournament keeps no set and names no course, so the blank of
   * Played at is "Not set", never "<course> (inherited)". Optional in the type for the reason `pickersHere` is; the entry page passes it.
   */
  courseOwed?: boolean;
  /** The venue set on the round itself. "" means it inherits. */
  courseId: string;
  /** Every venue this tournament may be played on. */
  venues: Array<{ id: string; name: string; cardNote?: PickedCardNote | null }>;
  /**
   * Every course the club has, not only the ones already on this tournament.
   *
   * With one venue there was nothing to offer, so the picker hid and the
   * round's venue could only be corrected from the Rounds screen — which is
   * the wrong place to be standing when you have just been handed a card
   * from a course the tournament does not know about. Choosing one adds it
   * to the tournament's venues, which is what the action does now.
   */
  library?: Array<{
    id: string;
    name: string;
    city?: string;
    tees?: Array<TeeLike & { rated: boolean }>;
    cardNote?: PickedCardNote | null;
  }>;
  /** The set this round is currently played from, or "" for the tournament's. */
  teeId?: string;
  /**
   * The set "the tournament's" resolves to on this round, resolved on the
   * server through `teeForPlay` — the chain that prices the cards. Only the
   * server knows the tournament's own choice; without it the option falls back
   * to guessing from the course, which named Blue on a medal off the Whites.
   */
  inheritedTeeName?: string;
  /** The venue this round resolves to, and whether it has a card. */
  venue: { name: string; courseId: string; hasCard: boolean } | null;
  /**
   * May choose the course and tees — STAFF, as `setStageCourse` is since
   * Ajay's decision of 2026-09-27 (it was organizer-only for a night).
   */
  canEdit: boolean;
  /**
   * May reach the national course DIRECTORY from the picker — the organizer
   * only, because `searchCourseDirectory` spends the app's shared lookup
   * allowance. An assistant picks from the club's own courses.
   */
  canSearchDirectory?: boolean;
  /**
   * A casual round, which has no tournament — so the inherited tees are the
   * ones the round was set up with, and are named that way.
   */
  casual?: boolean;
  /**
   * Is told when the course or its card is missing, even without `canEdit` —
   * staff, who enter the cards that need it. A player is not.
   */
  informed?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  /**
   * What a venue change would re-score, once the action has refused it.
   *
   * A venue change moves no stroke. It moves the STROKE INDEX those strokes
   * are scored against, so the handicap shots land on different holes and
   * every net result in the round changes with nothing on screen looking any
   * different. The count has to come from the server, and the organizer
   * cannot weigh the decision before they have it.
   */
  const [pendingVenue, setPendingVenue] = useState<{ id: string; cards: number } | null>(null);
  const [pending, startTransition] = useTransition();
  /** The rounds rule's refusal, or null: an empty sentence is never a reason to shut anything. */
  const shutBy = teesDoor || null;

  const missingCard = !!venue && !venue.hasCard;
  /**
   * NO COURSE AT ALL — which is not a quieter version of "no card", it is the
   * loudest state there is, and it was the one state this panel stayed silent
   * in.
   *
   * Every condition below asks what there is to CHOOSE BETWEEN, and each
   * answers zero on a tournament nobody has set a course for: no second
   * venue, no library to look elsewhere in, and `missingCard` is
   * `!!venue && !venue.hasCard`, which is false when there is no venue to
   * have a card. So the panel returned null, `ScoreEntryClient`'s per-match
   * picker was hidden by the same arithmetic one screen down, and score entry
   * offered no way whatsoever to say where the round was played.
   *
   * Measured on 2026-09-13 against the development database: of three
   * tournaments, TWO were in exactly this state — no venue row, no event
   * course, an empty club library — and neither could be given one from the
   * screen where the scores go in.
   *
   * It is the sharpest case because this picker is the only one in the app
   * with `searchDirectory` on. An empty library is precisely when the
   * directory is the ONLY possible answer, and precisely when the control
   * that reaches it disappeared.
   */
  const noVenue = !venue;
  /**
   * Shown when there is a real choice to make.
   *
   * Two venues is one. A card missing from the venue is another. The club
   * having OTHER courses is the third — that one used to be invisible, so a
   * single-venue tournament could not have a round's venue corrected here at
   * all, however many courses the club owned. And no venue at all is the
   * fourth; see above.
   *
   * With none of the four it stays hidden: the venue is already named in the
   * header beside the dates, and a dropdown of one is furniture.
   */
  const elsewhereToPlay = library.some((c) => !venues.some((v) => v.id === c.id));
  /**
   * A FIFTH REASON, and the same shape as the fourth.
   *
   * Every condition above asks what there is to choose between about the
   * COURSE. A club with one course and three sets of tees answers no to all of
   * them — and still has a real decision to make, because the medal is off the
   * whites and the club championship off the blues, and that decision moves
   * every net score in the round.
   *
   * Found by a test written for the picker below: it rendered nothing, because
   * the panel holding it was hidden by arithmetic that had never been asked to
   * account for tees. Exactly the fault #345 fixed one condition earlier, and
   * it was sitting directly underneath.
   */
  const setsToChooseFrom = (library.find((c) => c.id === venue?.courseId)?.tees ?? []).length > 1;

  /**
   * SOMEBODY WHO CANNOT CHANGE IT IS STILL TOLD WHAT IS WRONG.
   *
   * Written when choosing the venue was organizer-only (2026-09-26): an
   * assistant got the warning without the controls. Since Ajay's decision of
   * 2026-09-27 staff may choose it, so `canEdit` covers them and this branch is
   * for anybody else a caller marks `informed` — kept, because the rule it
   * states (whoever cannot fix it is still told) outlives who can fix it.
   */
  if (!canEdit) {
    // STAFF only. A player entering their own card does not set the venue for
    // the field and is not the person to chase it — the render test "shows
    // none of it to someone who cannot edit the tournament" pins that.
    if (!informed || (!noVenue && !missingCard)) return null;
    return (
      <div className="card elev-sm" style={{ marginBottom: 16, gap: 8, borderLeft: "3px solid var(--color-accent)" }}>
        <span className="card-title" style={{ fontSize: 14 }}>
          <Icon name="warning-circle" />{" "}
          {noVenue ? "No course set for this round" : `${venue!.name} has no card yet`}
        </span>
        <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
          Par and stroke index have nothing to come from, so net scores, Stableford points and every
          &ldquo;±&rdquo; on the board have nothing to measure against. The organizer sets the course
          for a round — ask them to before the cards go in.
        </p>
      </div>
    );
  }

  // The redesigned Score entry draws no "Played at" picker for a fixed course (the round's tees stay) (`scoreEntryAsksWhere`); a round with nowhere to score against still is told.
  const drawPickers = pickersHere || noVenue;
  if (!pickersHere && !setsToChooseFrom && !missingCard && !noVenue) return null;
  if (venues.length < 2 && !elsewhereToPlay && !missingCard && !noVenue && !setsToChooseFrom) {
    return null;
  }

  /**
   * The one card editor, opened on this course.
   *
   * Deep-linked rather than "go to Tournament details and find it": the whole
   * point of raising this here is that somebody is mid-task, and a correction
   * that costs a hunt is a correction that does not get made.
   */
  const editHref = venue ? `/event?course=${encodeURIComponent(venue.courseId)}` : "/event";

  const pickable = [...venues, ...library.filter((c) => !venues.some((v) => v.id === c.id))];
  /**
   * WHAT THE PICKER IS ALREADY SAYING ABOUT THIS CARD, so this panel does not
   * say it again (walked at 393px on 2026-10-04: two warnings about one card,
   * stacked above the first hole). The picker speaks only for a course it has
   * CHOSEN — an inherited venue leaves it silent, and then the panel's own
   * sentence is the only one.
   */
  const pickerNote =
    courseId && !missingCard && !noVenue ? pickable.find((c) => c.id === courseId)?.cardNote ?? null : null;

  /**
   * The sets belonging to the course this round actually resolves to.
   *
   * `venue.courseId` rather than the round's own `courseId`, because a round
   * that inherits the tournament's venue has an empty one — and a tee picker
   * that disappeared the moment a round inherited would be missing on exactly
   * the rounds nobody has configured, which is most of them.
   */
  const teesHere = library.find((c) => c.id === venue?.courseId)?.tees ?? [];
  // The server's answer when it gave one; the course's default only for a
  // caller that could not say (it cannot know the tournament's own choice).
  const inheritedName =
    inheritedTeeName !== undefined ? inheritedTeeName : defaultTeeFor(venue?.courseId ?? null, teesHere)?.name ?? "";
  const setTee = (id: string) =>
    startTransition(async () => {
      // No nine: this panel does not know it, and saying "full" reset a back-nine round to the front.
      const res = await setStageCourse(stageId, venue?.courseId ?? null, undefined, true, id || null);
      if (!res.ok) setError(res.error ?? "Couldn't set the tees for this round.");
      else router.refresh();
    });

  return (
    <>
    <div
      className="card elev-sm"
      style={{
        marginBottom: 16,
        gap: 8,
        ...(missingCard || noVenue ? { borderLeft: "3px solid var(--color-accent)" } : {}),
      }}
    >
      {/* `noVenue` too, and it is the reason this gate exists at all rather
          than the picker simply always rendering: with an empty library and
          no venues there is nothing in `options`, which reads like a broken
          control — until you remember `searchDirectory` is on here, so typing
          three letters reaches the whole catalogue and adds what it finds to
          the library on the way past. A picker with an empty local list is
          the right control here; a hidden one is not. */}
      {drawPickers && (venues.length > 1 || library.length > 0 || noVenue) && (
        <CoursePicker
          label="Played at"
          /* THIS is where a round's venue is chosen, so it reaches the whole
             catalogue and not just the four courses the club has entered so
             far. It was off here and on in Tournament details, which meant
             the same question — where are we playing — got a different answer
             depending on which screen asked it. A society that plays
             somewhere new every month meets that difference immediately.

             Deliberately NOT switched on in score entry: see the note there.
             Setting a venue and recording where a match happened to be played
             are different acts, and only one of them should invite a search. */
          searchDirectory={canSearchDirectory}
          /* The tournament's own venues first, then the rest of the club's
             library — same list, in the order a round is most likely to
             want. Deduped, because a venue is in both. */
          options={pickable}
          value={courseId}
          // Shut by the rounds rule as the tees are: a venue moves the stroke index the frozen handicaps were worked against.
          disabled={pending || shutBy !== null}
          // The "no card yet" block below says it louder, with the fix.
          showCardNote={!missingCard && !noVenue}
          // Empty means inherit, and the label names what that resolves to,
          // so a blank is never presented as "nowhere".
          // A round owed its course inherits none: the tournament names no course (`courseOwedFact`).
          noneLabel={venue && !courseOwed ? `${venue.name} (inherited)` : "Not set"}
          hint="The card this whole round is scored against."
          onChange={(id) =>
            startTransition(async () => {
              const res = await setStageCourse(stageId, id || null);
              if (res.needsConfirm) {
                setPendingVenue({ id, cards: res.cards ?? 0 });
                return;
              }
              if (!res.ok) setError(res.error ?? "Couldn't set the venue for this round.");
              else router.refresh();
            })
          }
        />
      )}

      {/* AND WHICH SET, beside where it is played, because they are one
          question asked twice otherwise. Course handicap is
          Index x Slope/113 + (CR - Par) and the slope belongs to the tee, so a
          round with a venue and no tee is only half answered — and the half
          that is missing is the half that decides how many shots change hands.

          Only when the course this round resolves to actually has sets on
          file. A club that has not entered its ratings is told so on the card
          instead, which is where a reader meets the consequence. */}
      {teesHere.length > 1 && (
        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, flexWrap: "wrap" }}>
          <span className="text-muted">Tees</span>
          <select
            className="input"
            // Room for the arrow: "Blue (as set up)" was clipped to "Blue
            // (as set u" under it at 393px. 44px tall for a thumb.
            style={{ width: "auto", minWidth: 0, maxWidth: "100%", fontSize: 13, padding: "6px 30px 6px 10px", minHeight: 44 }}
            value={teeId}
            disabled={pending || shutBy !== null}
            aria-describedby={shutBy !== null ? `tees-door-${stageId}` : undefined}
            onChange={(e) => setTee(e.target.value)}
          >
            {/* Named rather than blank, and named with what it resolves to —
                the same rule the course picker above follows for "inherited". */}
            <option value="">{inheritedLabel(inheritedName, casual)}</option>
            {teesHere.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.rated ? "" : " — unrated"}
              </option>
            ))}
          </select>
          <span className="text-muted" style={{ fontSize: 13 }}>
            decides the shots, and is printed on every card
          </span>
        </label>
      )}

      {/* Beside the control, and holding the number the server counted. The
          decision is not "change the venue" — it is "re-score 37 cards that
          are already in", and nobody can make that one without the count. */}
      {pendingVenue && (
        <div
          style={{
            marginTop: 8,
            padding: "8px 10px",
            border: "1px solid var(--color-accent)",
            borderRadius: 8,
            fontSize: 13,
            lineHeight: 1.55,
          }}
        >
          <b>
            <Icon name="warning" /> This round already has {pendingVenue.cards} card
            {pendingVenue.cards === 1 ? "" : "s"} entered.
          </b>
          <div className="text-muted" style={{ marginTop: 4 }}>
            Changing where it was played re-scores them. No stroke is altered — the shots are
            allocated off the new course&rsquo;s stroke index instead, so every net result in the
            round can move and nothing on screen looks any different afterwards.
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={pending}
              onClick={() => {
                const chosen = pendingVenue.id;
                setPendingVenue(null);
                startTransition(async () => {
                  const res = await setStageCourse(stageId, chosen || null, undefined, true);
                  if (!res.ok) setError(res.error ?? "Couldn't set the venue for this round.");
                  else router.refresh();
                });
              }}
            >
              Change it anyway
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setPendingVenue(null)}>
              Leave it as it is
            </button>
          </div>
        </div>
      )}

      {noVenue ? (
        <>
          {/* Said here because here is where the scores are about to go in.
              The card below this panel is already drawing hole numbers with
              no par and no stroke index under them, which reads as a card
              that has not loaded rather than a tournament with no course. */}
          <span className="card-title" style={{ fontSize: 14 }}>
            <Icon name="warning-circle" /> No course set for this round
          </span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            Par and stroke index have nothing to come from, so net scores, Stableford points and
            every &ldquo;±&rdquo; on the board have nothing to measure against. Find the course
            above — it is added to your club&rsquo;s library on the way past, and every round
            played there uses the same card.
          </p>
        </>
      ) : missingCard ? (
        <>
          <span className="card-title" style={{ fontSize: 14 }}>
            <Icon name="warning-circle" /> {venue!.name} has no card yet
          </span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            Par and stroke index are missing, so net scores, Stableford points and every
            &ldquo;±&rdquo; on the board have nothing to measure against. Enter the card once and
            every round played here uses it.
          </p>
          <Link className="btn btn-primary" href={editHref} style={{ alignSelf: "flex-start" }}>
            <Icon name="note-pencil" /> Enter this course&rsquo;s card
          </Link>
        </>
      ) : pickerNote ? (
        // The picker has said what is wrong (or that it was checked). Only the
        // way to fix it is left to add, and only when there is something to fix.
        pickerNote.warn &&
        venue && (
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
            <Link href={editHref}>Correct {venue.name}&rsquo;s card</Link> — it is stored once, for
            every round played there.
          </p>
        )
      ) : (
        venue && (
          // The card is right there in the grid below — par and S.I. on their
          // own rows — so this does not repeat it. It only says where to go
          // when reading it shows something wrong.
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
            Check par and stroke index on the card below against the real one.{" "}
            <Link href={editHref}>Correct {venue.name}&rsquo;s card</Link> if anything is out — it
            is stored once, for every round played there.
          </p>
        )
      )}

      {error && (
        <p className="form-error">
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </div>
    {/* WHY BOTH ARE SHUT, said before anybody presses (J12, PR 7b): the rounds
        rule's own sentence, the one `setStageCourse` would refuse with. Said wherever either
        control is drawn — the venue picker alone on a course with one set.
        UNDER THE CARD (`order`, in `.entry-stack`; 31 Dec 2026), its space kept once said: it comes and goes with the round's
        scores, and the card is not to move under the hand that taps them. */}
    <div style={{ order: 1 }} ref={(el) => { if (el) el.style.minHeight = `${el.offsetHeight}px`; }}>
      {shutBy !== null && (drawPickers ? teesHere.length > 1 || venues.length > 1 || library.length > 0 || noVenue : teesHere.length > 1) && (
        <p id={`tees-door-${stageId}`} data-testid="tees-door" className="text-muted" style={{ fontSize: 13, margin: "8px 0 16px", lineHeight: 1.5 }}>
          <Icon name="lock-simple" /> {shutBy}
        </p>
      )}
    </div>
    </>
  );
}
