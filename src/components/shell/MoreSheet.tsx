"use client";
import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import { roleName } from "@/lib/roles";
import type { PhoneGroup } from "@/lib/nav-phone";
import { AccountParts, type Who } from "./AccountParts";

/**
 * MORE, ON A PHONE (RD-16): every room that is not a tab, in a sheet from the bottom of the window.
 *
 * THE PHONE'S BACK BUTTON CLOSES IT, as it closes everything else on a phone. Opening it adds one entry to the history, on the same
 * address; Back takes it off, and so do Escape, the cross and a press outside, so no closed sheet is ever left behind to go Back
 * through. A room opened from it takes that entry's place (`replace`), so Back from the room is the screen she opened More on.
 *
 * A native `<dialog>`, so the page behind it cannot be reached by a finger, the keyboard or a screen reader, Escape is the browser's, and
 * the keyboard goes back to More. It is open on ONE address, as every panel of the shell is: the layout stays mounted as she moves.
 */
export function MoreSheet({ groups, at, here, who }: { groups: readonly PhoneGroup[]; at: string | null; here: string; who: Who }) {
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === here;
  const button = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  /** The history holds an entry for the open sheet, not yet taken off. */
  const entry = useRef(false);
  /** Where and when More was pressed: the second press of a double one lands on the sheet just opened, where Sign out is. */
  const pressed = useRef({ at: 0, x: 0, y: 0 });
  const again = (e: MouseEvent) => e.timeStamp - pressed.current.at < 500 && Math.abs(e.clientX - pressed.current.x) < 24 && Math.abs(e.clientY - pressed.current.y) < 24;
  const title = useId();

  const show = (e: MouseEvent) => {
    if (entry.current) return;
    pressed.current = { at: e.timeStamp, x: e.clientX, y: e.clientY };
    window.history.pushState({ moreSheet: true }, "");
    entry.current = true;
    setOpenOn(here);
  };
  /** Closed by anything but Back and a room: its entry goes with it. */
  const leave = () => {
    setOpenOn(null);
    if (!entry.current) return;
    entry.current = false;
    window.history.back();
  };

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) {
      // Closed already by Back, by a room, or by the address moving on: nothing more to take off.
      entry.current = false;
      d.close();
      // The browser gives the keyboard its place back; Safari, which never gives a pressed button the focus, is told.
      button.current?.focus({ preventScroll: true });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const back = () => {
      entry.current = false;
      setOpenOn(null);
    };
    window.addEventListener("popstate", back);
    // Turned on its side past the phone's width the sheet is not drawn, and a dialog nobody can see would still hold the page.
    const wide = window.matchMedia("(min-width: 821px)");
    const turned = () => {
      if (!wide.matches) return;
      setOpenOn(null);
      if (!entry.current) return;
      entry.current = false;
      window.history.back();
    };
    wide.addEventListener("change", turned);
    return () => {
      window.removeEventListener("popstate", back);
      wide.removeEventListener("change", turned);
    };
  }, [open]);

  /** A room was pressed: it takes the sheet's place in the history. The room she is in only closes it; a new tab leaves it as it is. */
  const go = (e: MouseEvent, isHere: boolean) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (isHere) {
      e.preventDefault();
      leave();
      return;
    }
    entry.current = false;
    setOpenOn(null);
  };

  return (
    <>
      <button ref={button} type="button" className="sp-tab" aria-haspopup="dialog" aria-expanded={open} onClick={show}>
        <Icon name="list" />
        <span>More</span>
      </button>
      <dialog
        ref={dialog}
        className="sp-sheet"
        aria-labelledby={title}
        // The place is part of it, so a quick press on any other row is never lost.
        onClickCapture={(e) => {
          if (!again(e)) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onCancel={(e) => {
          e.preventDefault();
          leave();
        }}
        // Shut by the browser itself (Android's Back may ask the dialog before the history): the page is told, and the entry goes.
        onClose={() => {
          if (open) leave();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) leave();
        }}
      >
        {open && <SheetBody title={title} groups={groups} at={at} here={here} who={who} go={go} leave={leave} />}
      </dialog>
    </>
  );
}

/** What the sheet holds: drawn only while it is open, so a closed one puts no second link to a room in the page. */
export function SheetBody({
  title,
  groups,
  at,
  here,
  who,
  go,
  leave,
}: {
  title: string;
  groups: readonly PhoneGroup[];
  at: string | null;
  here: string;
  who: Who;
  go: (e: MouseEvent, isHere: boolean) => void;
  leave: () => void;
}) {
  const uid = useId();
  return (
    <div className="sp-sheet-body">
      <div className="sp-sheet-head">
        <h2 id={title} className="sp-sheet-title">
          More
        </h2>
        <button type="button" className="sp-close" aria-label="Close" onClick={leave}>
          <Icon name="x" />
        </button>
      </div>
      {groups.map(
        (g) =>
          g.rows.length > 0 && (
            <div key={g.key} role="group" aria-labelledby={`${uid}${g.key}`} data-group={g.key}>
              <h3 id={`${uid}${g.key}`} className="sp-sheet-group">
                {g.title}
              </h3>
              <ul className="sp-rows">
                {g.rows.map(
                  (r) =>
                    r.href && (
                      <li key={r.key} className="sp-row" data-key={r.key}>
                        {r.icon && <Icon name={r.icon} />}
                        <span className="sp-row-body">
                          <Link href={r.href} prefetch={false} replace className="sp-link" aria-current={r.key === at ? "page" : undefined} aria-describedby={r.stop ? `${uid}${r.key}-says` : undefined} onClick={(e) => go(e, r.key === at)}>
                            {r.label}
                          </Link>
                          {r.stop && (
                            <span id={`${uid}${r.key}-says`} className="sp-word" data-state={r.stop.state}>
                              {r.stop.word}
                            </span>
                          )}
                        </span>
                      </li>
                    ),
                )}
              </ul>
            </div>
          ),
      )}
      <div className="sp-account">
        <Link href="/account" prefetch={false} replace className="sp-account-row" aria-current={here === "/account" ? "page" : undefined} onClick={(e) => go(e, here === "/account")}>
          Your account <span className="sp-who">{`${who.name} · ${roleName(who.viewRole, who.organizer)}`}</span>
        </Link>
        <AccountParts role={who.role} viewRole={who.viewRole} organizer={who.organizer} row="sp-account-row" />
      </div>
    </div>
  );
}
