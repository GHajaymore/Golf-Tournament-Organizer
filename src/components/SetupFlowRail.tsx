import Link from "@/components/RoomLink";
import { Icon } from "./Icon";
import { positionOf, type SetupFlow } from "@/lib/domain/setup-flow";
import { LAUNCH_WORDS } from "@/lib/domain/launch-words";
import { LAUNCH_DOES, VISIBILITY_IS_ELSEWHERE } from "@/lib/domain/lifecycle-state";

/**
 * Where you are in setting the tournament up, and what is next.
 *
 * A server component, deliberately: it is four links and a count, and shipping
 * a client bundle to render them would put JavaScript between an organizer and
 * the one thing on the screen that tells them where they are.
 *
 * It renders NOTHING once setup is complete and the tournament has been
 * launched. A progress rail reading "4 of 4" across the top of every screen
 * for the rest of the season is furniture, and these screens are worked for
 * months after setup is done.
 *
 * The one thing between those two states is the hand-off below.
 */
export function SetupFlowRail({ flow, href }: { flow: SetupFlow | null; href: string }) {
  // Null for a match — nothing to set up, so nothing to guide through. Taken
  // here rather than at four call sites, so a screen cannot forget. And
  // nothing once it is launched: see `launched` on SetupFlow.
  if (!flow || flow.launched) return null;

  /**
   * FINISHED, AND NOT YET LAUNCHED.
   *
   * The gap this closes was in the first version of this rail: it guided an
   * organizer through four steps and then vanished, at the exact moment the
   * tournament became real. Nothing said they were finished, and nothing said
   * what launching would do.
   *
   * THIS HEADER USED TO SAY "still invisible to everybody in it" — that until
   * it is launched, nobody in the field can see their schedule, their card or
   * the leaderboard. That is false, and the comment thirty lines below says so
   * from a measurement: on 2026-09-11, as a player on a `draft` tournament,
   * the board rendered, the card rendered, and it offered to certify.
   * `launchTournament` writes status and launchedAt and
   * nothing else; visibility is `leaderboardVisibility`, which is a different
   * setting on a different screen.
   *
   * So the copy was corrected and this paragraph was not — leaving the file
   * asserting in its header the thing it disproves in its body, which is the
   * version a reader skimming for context takes away. Same disease as two
   * screens disagreeing, one layer down: see `LAUNCH_DOES`, which both the
   * live copy here and the dashboard warning now read so they cannot drift.
   *
   * One card, on the setup screens only, and it clears itself the moment the
   * tournament is launched. It offers the launch rather than performing it:
   * launching locks configuration, which is an organizer's decision and not a
   * tidy-up this component may do for them.
   */
  if (flow.readyToLaunch) {
    return (
      <div
        // `setup-flow-rail`: the lifecycle stepper (B03) is this rail grown to the whole
        // tournament; while it is shown, this stands aside (lifecycle-stepper.css).
        className="card elev-sm setup-flow-rail"
        style={{ marginBottom: 16, gap: 8, borderLeft: "3px solid var(--color-accent-2)" }}
      >
        <span className="card-title" style={{ fontSize: 14, display: "flex", alignItems: "center", gap: 7 }}>
          <Icon name="check-circle" weight="fill" style={{ color: "var(--color-accent-2-200)" }} />{" "}
          {/* NOTHING HOLDS LAUNCH, which is not the same as every part ticked
              (state machine PR 3). A medal with one field leaves Flights open,
              and a club may leave the money answer: both are optional (the
              panel's 8.2 table), so the guide stops waiting — and says so,
              rather than claiming parts done that are not. */}
          {flow.doneCount === flow.steps.length
            ? `Setup is done — all ${flow.steps.length} parts`
            : `${LAUNCH_WORDS.phase} — ${flow.doneCount} of ${flow.steps.length} done, the rest optional`}
        </span>
        {/* Which parts are still open, each marked "Optional" — the strip
            stays while one is, so the optional step is on the rail, not gone. */}
        {flow.doneCount < flow.steps.length && <StepStrip flow={flow} href={href} />}
        {/* WHAT AN OPEN OPTIONAL STEP IS WAITING FOR, in its own words (J27).
            The checklist that carries a step's `missing` is hidden in this very
            state, so the words would never be read. Tees that cannot give a
            Course Handicap are the case; a step whose line only says "Optional"
            has nothing more to add. */}
        {flow.steps
          .filter((s) => !s.done && s.optional && s.missing && !/^Optional/.test(s.missing))
          .map((s) => (
            <p key={s.key} className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6, maxWidth: "68ch" }}>
              <Link href={s.key === "event" ? "/event#courses" : s.href} style={{ color: "var(--color-accent-200)" }}>
                {s.label}
              </Link>
              {": "}
              {s.missing}
            </p>
          ))}
        {/* NAMES THE SCREEN, NOT A BUTTON ON IT.
            "Launch it from the dashboard" was wrong for the commonest case:
            a tournament still in draft was offered "Start taking entries"
            there (until G1, 2026-10-31), not "Launch", so this would have sent an organizer looking
            for a control that is two lifecycle steps away. Same fault as a
            refusal telling somebody to press a button that no longer exists —
            and the dashboard's own status bar already walks the steps. */}
        {/* IT DOES NOT HAND OUT ACCESS, and this used to say it did:
            "Nobody in the field can see any of it yet … that is what opens
            their schedule, their card and the leaderboard to them."

            Measured on 2026-09-11 as a player on a `draft` tournament — the
            board rendered, the card rendered, and it offered to certify.
            `launchTournament` writes status and launchedAt and
            nothing else; `canSeeLeaderboard` reads `leaderboardVisibility`.
            See `LAUNCH_DOES` in domain/lifecycle-state.ts, which both this and
            the dashboard warning now read so they cannot drift apart again. */}
        {/* ONE THING LEFT, when the launch gate still says no.
            The steps take a date OR a venue; launching needs a date. This
            panel promised "take it live" over a Launch button the dashboard
            then disabled — so it asks the gate and says what it said, in the
            gate's own words, before sending anybody anywhere. */}
        {flow.launchBlocked ? (
          <p style={{ fontSize: 13, margin: 0, lineHeight: 1.6, maxWidth: "68ch" }}>
            <b>One thing before it can go live.</b> {flow.launchBlocked}
          </p>
        ) : (
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6, maxWidth: "68ch" }}>
            The dashboard is where you take it live; entries are taken on Entries, by publishing the sign-up link. {LAUNCH_DOES}{" "}
            {VISIBILITY_IS_ELSEWHERE}
          </p>
        )}
        {/* To the screen that fixes it. With every step done the gate can
            only be refusing the DATE — the steps already require a round and a
            field — and dates are set on Tournament details, not the dashboard. */}
        {flow.launchBlocked ? (
          <Link href="/event" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
            <Icon name="calendar-blank" /> Open {flow.steps.find((s) => s.href === "/event")?.label ?? "Tournament details"}
          </Link>
        ) : (
          <Link href="/dashboard" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
            <Icon name="rocket-launch" /> Go to the dashboard
          </Link>
        )}
      </div>
    );
  }

  if (flow.complete) return null;
  const { step } = positionOf(flow, href);

  return (
    <div className="card elev-sm setup-flow-rail" style={{ marginBottom: 16, gap: 12 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <span className="card-kicker">Setting up</span>
        <span className="text-muted" style={{ fontSize: 13 }}>
          {flow.doneCount} of {flow.steps.length} done
        </span>
      </div>

      <StepStrip flow={flow} href={href} />

      {/* The question this screen answers, and what is still missing — said
          on the screen itself rather than only in a checklist somewhere else.
          Shown only while this step is unfinished, so a screen revisited to
          change a date is not told it is incomplete. */}
      {/* What is still missing is said ONCE, beside the Next button at the foot of
          the screen where the press is (`SetupFlowFooter`) — it was said here too,
          and in "To sort out" (2026-10-16, "redundancies"). */}
      {step?.done && flow.current && (
        <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
          {/* "Still to do", not "Next": the outstanding step is often BEHIND
              this one — anybody who reaches Rounds first has a finished
              screen pointing back at Tournament details — and calling that
              "next" sends a reader looking forwards for it. */}
          <Icon name="check-circle" /> This part is done. Still to do:{" "}
          <Link href={flow.current.href} style={{ color: "var(--color-accent-200)" }}>
            {flow.current.label}
          </Link>
          .
        </p>
      )}
    </div>
  );
}

/**
 * THE STEPS, IN A ROW — each a link, ticked, "Now" on the one on screen, and
 * "Optional" on one nothing waits for. Drawn while setting up, and on the
 * ready-to-launch card while an optional step is still open (PR 3), so a
 * medal's Flights stays on the rail marked optional (Golf Pro, 8.2) rather
 * than vanishing with the guide.
 */
function StepStrip({ flow, href }: { flow: SetupFlow; href: string }) {
  return (
      /* Scrolls rather than wraps at narrow widths: four steps in a broken
          row lose the left-to-right reading that IS the progress. The page
          body never scrolls sideways — this container does. */
      <div style={{ overflowX: "auto", margin: "0 -2px", padding: "0 2px" }}>
        <ol
          style={{
            display: "flex",
            alignItems: "stretch",
            gap: 6,
            listStyle: "none",
            margin: 0,
            padding: 0,
            minWidth: "min-content",
          }}
        >
          {flow.steps.map((s, i) => {
            const here = s.href === href;
            // The 200 steps, which are the TEXT steps (7:1, themes.test). This
            // is an 11px bold uppercase label, and the "Now" pill sits on a
            // 12% tint of the accent — where step 500 measures 3.05:1 for the
            // worst club palette. See accent-is-not-a-text-colour.test.ts.
            // The colour follows the word (2026-10-16): the step marked "Now" is the
            // one on screen, so it takes the accent — it followed the first gap
            // elsewhere, and two steps looked emphasised at once (the UI/UX
            // designer on the review panel). The first gap is named in the line
            // below the strip ("Still to do: …").
            const tone = s.done
              ? "var(--color-accent-2-200)"
              : here
                ? "var(--color-accent-200)"
                : "var(--color-neutral-500)";
            return (
              <li key={s.key} style={{ flex: "1 1 0", minWidth: 132 }}>
                {/* Every step stays a link, including the ones still to do.
                    The guide is the emphasis and the Next button, not a
                    barrier — an organizer running their ninth event of the
                    season knows which screen they want. */}
                <Link
                  href={s.href}
                  aria-current={here ? "step" : undefined}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 3,
                    height: "100%",
                    minHeight: 44,
                    padding: "8px 10px",
                    borderRadius: 9,
                    textDecoration: "none",
                    color: "var(--color-text)",
                    background: here ? "color-mix(in srgb, var(--color-accent) 12%, transparent)" : "transparent",
                    border: `1px solid ${here ? "var(--color-accent)" : "var(--color-divider)"}`,
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: tone, fontWeight: 700 }}>
                    {s.done ? <Icon name="check-circle" weight="fill" /> : <span>{i + 1}</span>}
                    <span style={{ textTransform: "uppercase", letterSpacing: "0.04em" }}>
                      {/* "NOW" IS THE STEP ON SCREEN (2026-10-16). It was the
                          first unfinished step wherever the organizer stood, so
                          on Rounds & formats the strip said "Now" over
                          Tournament details — read as being on the wrong page.
                          The first gap keeps its colour, and the line below
                          names it: "Still to do: Tournament details". */}
                      {/* "OPTIONAL" for a step nothing waits for (PR 3): a medal's
                          flights read "Optional — one field" and never "No
                          flights yet" (D1, the Golf Pro's ruling). */}
                      {s.done ? "Done" : here ? "Now" : s.optional ? "Optional" : ""}
                    </span>
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.3 }}>{s.label}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      </div>
  );
}

/**
 * Back and onward, at the bottom of the screen where the work ends.
 *
 * At the BOTTOM, and that is the whole point of it being a second component.
 * "It's hard to go back" is a complaint about arriving at the end of a long
 * settings screen with nothing there — the only way onward being to scroll all
 * the way up and find the next name in a sidebar of twenty. A control that
 * appears where the reading stops costs one tap; the same control at the top
 * costs a scroll and a search.
 */
export function SetupFlowFooter({
  flow,
  href,
  quiet = false,
}: {
  flow: SetupFlow | null;
  href: string;
  /**
   * Next drawn as a quiet button, because the screen has a filled one of its own: Rounds & formats
   * as a timeline (step 2, behind its switch) fills the button of the one thing that still needs
   * doing, and a screen has one filled button (the design brief of 2 Nov, rule 2).
   */
  quiet?: boolean;
}) {
  // Nothing at the foot of the page once setup is done — the hand-off in the
  // rail above says the one remaining thing, and saying it twice on one screen
  // would make it an instruction rather than an offer.
  if (!flow || flow.complete || flow.launched) return null;
  const { step, back, next } = positionOf(flow, href);
  if (!step) return null;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        flexWrap: "wrap",
        marginTop: 20,
        paddingTop: 16,
        borderTop: "1px solid var(--color-divider)",
      }}
    >
      {back ? (
        <Link href={back.href} className="btn btn-secondary">
          <Icon name="arrow-left" /> {back.label}
        </Link>
      ) : (
        <span />
      )}
      <div style={{ flex: 1 }} />
      {next && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", justifyContent: "flex-end" }}>
          {/* NEXT ALWAYS GOES (2026-10-16, the review panel on Ajay's "redundancies").
              It waited, greyed, with the step's missing piece beside it — said a
              third time on Rounds & formats, after the strip and "To sort out", and
              read as if the dates blocked the next screen. Every step is a link in
              the strip already; what is left is said once, where it is fixed. */}
          <Link href={next.href} className={quiet ? "btn btn-secondary" : "btn btn-primary"}>
            Next: {next.label} <Icon name="arrow-right" />
          </Link>
        </div>
      )}
    </div>
  );
}
