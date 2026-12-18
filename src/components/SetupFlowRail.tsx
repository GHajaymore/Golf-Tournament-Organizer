import Link from "@/components/RoomLink";
import { Icon } from "./Icon";
import { positionOf, type SetupFlow } from "@/lib/domain/setup-flow";

/*
 * THE SET-UP RAIL IS GONE (B5, the Golf Product Lead, 10 Dec 2026). The rail across the top of each set-up screen ("3 of 6
 * done") was the second count of how far a tournament is; the lifecycle track (`LifecycleStepper`) is the one count now, on
 * for good, and the rail had stood aside behind it (`display: none`) since the stepper was first drawn. What stays here is
 * the footer: back and onward where the reading stops. The file keeps its name so the six set-up screens import one place.
 */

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
  // Nothing at the foot of the page once setup is done: the track above says the one remaining thing, and saying it twice
  // on one screen would make it an instruction rather than an offer.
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
              read as if the dates blocked the next screen. Every step is a link on
              the track already; what is left is said once, where it is fixed. */}
          <Link href={next.href} className={quiet ? "btn btn-secondary" : "btn btn-primary"}>
            Next: {next.label} <Icon name="arrow-right" />
          </Link>
        </div>
      )}
    </div>
  );
}
