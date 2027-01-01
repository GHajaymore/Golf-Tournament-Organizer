"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

/** What is drawn before the first press. */
type AtRest =
  | {
      /** Resting tooltip, and the accessible name when there is no label. */
      title: string;
      rest?: undefined;
    }
  | {
      /**
       * A control of the caller's own at rest, where the thing pressed is not a button with an icon: a name in a pot
       * (`PersonChip`). Its press is `ask`; the armed pair takes its place and is the same one as everywhere.
       */
      rest: (ask: () => void) => React.ReactNode;
      title?: undefined;
    };

/**
 * A destructive control that takes two taps.
 *
 * The money ledger had this and nothing else did, so the same fault was
 * sitting on nine other screens: an unlabelled trash icon, often beside a
 * harmless one, wired straight to an action that destroys a record with no
 * undo. On a phone the two are a thumb's width apart. "Delete season" was a
 * plain secondary button that ended a season on one press.
 *
 * Written once rather than nine times because it was already written twice —
 * the ledger's and the announcement composer's — and a third copy is how the
 * next one gets a slightly different answer.
 *
 * NOT a substitute for `window.confirm` everywhere. A modal is right when the
 * consequence needs a sentence to explain (removing players who have already
 * played is a WITHDRAWAL, and registration says so in a dialog). This is for
 * the ordinary case: one row, one irreversible verb, no explanation needed
 * beyond the word itself.
 */
export function ConfirmButton({
  onConfirm,
  confirmLabel,
  label,
  title,
  rest,
  icon = "trash",
  keepLabel = "Keep",
  note,
  saysAName = false,
  disabled = false,
  describedBy,
  className = "btn btn-icon",
  style,
}: {
  onConfirm: () => void;
  /** The armed button's words. Say the verb and the thing: "Delete season". */
  confirmLabel: string;
  /** Resting label. Omit for an icon-only control. */
  label?: string;
  icon?: string;
  keepLabel?: string;
  /**
   * One short line shown BESIDE the armed pair, for the reassurance or the
   * consequence that decides the answer — "rounds played keep their results".
   *
   * Visible text rather than a `title`, because the moment somebody is
   * deciding whether to go through with it is the moment they need to read it,
   * and a tooltip is not readable on the phone this is being tapped on. Two of
   * these were sitting in `no-tooltip-refusals`' known-debt list.
   */
  note?: string;
  /**
   * Set when either press says a name (a player, a club, a team): both then take `btn-name` and wrap, so a long name
   * cannot push a phone's page sideways. Only in a row that wraps; the short ones in a table's row stay on one line.
   */
  saysAName?: boolean;
  disabled?: boolean;
  /** The id of a line on the screen that says why it is greyed. */
  describedBy?: string;
  className?: string;
  style?: React.CSSProperties;
} & AtRest) {
  const [armed, setArmed] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);

  // Focus the SAFE option once the armed pair has actually rendered, not the
  // destructive one. A keyboard user who presses Enter twice — on a control
  // they reached with the keyboard in the first place — must land on "Keep";
  // focusing the confirm button would turn a double-press into exactly the
  // deletion this exists to prevent. In an effect rather than in the click
  // handler because the button being focused does not exist until the state
  // change has committed.
  useEffect(() => {
    if (armed) keepRef.current?.focus();
  }, [armed]);

  if (armed) {
    return (
      <>
        {/* Its own key, so it is a new control and never the resting one with new words: a double tap must not answer
            the question it has just asked (SecondTapGuard tells the two apart by the element). */}
        <button
          key="yes"
          type="button"
          className={saysAName ? "btn btn-name touch-target" : "btn touch-target"}
          style={{ fontSize: 13, color: "var(--color-danger)", whiteSpace: saysAName ? undefined : "nowrap" }}
          disabled={disabled}
          aria-describedby={describedBy}
          onClick={() => {
            setArmed(false);
            onConfirm();
          }}
        >
          <Icon name={icon} /> {confirmLabel}
        </button>
        <button
          ref={keepRef}
          type="button"
          className="btn btn-secondary touch-target"
          style={{ fontSize: 13 }}
          onClick={() => setArmed(false)}
        >
          {keepLabel}
        </button>
        {note && (
          <span className="text-muted" style={{ fontSize: 13, alignSelf: "center" }}>
            {note}
          </span>
        )}
      </>
    );
  }

  if (rest) return rest(() => setArmed(true));

  return (
    <button
      type="button"
      className={saysAName ? `${className} btn-name` : className}
      title={title}
      aria-label={label ? undefined : title}
      disabled={disabled}
      aria-describedby={describedBy}
      style={style}
      onClick={() => setArmed(true)}
    >
      <Icon name={icon} />
      {label ? ` ${label}` : ""}
    </button>
  );
}
