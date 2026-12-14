"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import Link from "@/components/RoomLink";
import { Icon } from "@/components/Icon";
import { setPreviewAction, signOutAction } from "@/app/actions/auth";
import { releaseThisDevicesPush } from "@/lib/push-client";
import { roleName } from "@/lib/roles";
import type { ShellRow } from "@/lib/nav-shell";
import { pathOf } from "@/lib/shell-here";

type Role = "admin" | "assistant" | "player";

/**
 * THE TOP BAR'S MORE: the screens used now and then, the account, Viewing as, and Sign out. Everything the sidebar's foot held.
 *
 * A DISCLOSURE, not a menu widget: a button that says whether it is open, and a list of ordinary links under it in the reading
 * order. Escape closes it and gives the keyboard its place back; so does a press anywhere else, and so does going somewhere (it is
 * open on ONE address, as the publish dialog is: the layout stays mounted as an organizer moves).
 */
export interface AccountMenuProps {
  rows: readonly ShellRow[];
  name: string;
  initials: string;
  role: Role;
  viewRole: Role;
  /** The club's word for who runs it. */
  organizer: string;
  here: string;
}

export function AccountMenu({ rows, name, initials, role, viewRole, organizer, here }: AccountMenuProps) {
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === here;
  const [pending, startTransition] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpenOn(null);
      button.current?.focus();
    };
    const press = (e: PointerEvent) => {
      if (e.target instanceof Node && !box.current?.contains(e.target)) setOpenOn(null);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", press);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", press);
    };
  }, [open]);

  return (
    <div ref={box} className="sh-account">
      <button ref={button} type="button" className="sh-more" aria-expanded={open} aria-controls={id} onClick={() => setOpenOn(open ? null : here)}>
        <span className="sh-initials" aria-hidden="true">
          {initials}
        </span>
        More <Icon name="caret-down" />
      </button>
      <div id={id} className="sh-panel" hidden={!open}>
        {rows.length > 0 && (
          <ul className="sh-panel-list">
            {rows.map(
              (r) =>
                r.href && (
                  <li key={r.key}>
                    <Link href={r.href} prefetch={false} className="sh-panel-link" aria-current={pathOf(r.href) === here ? "page" : undefined}>
                      {r.label}
                    </Link>
                  </li>
                ),
            )}
          </ul>
        )}
        <Link href="/account" prefetch={false} className="sh-panel-link sh-you" aria-current={here === "/account" ? "page" : undefined}>
          Your account <span className="sh-you-who">{`${name} · ${roleName(viewRole, organizer)}`}</span>
        </Link>
        {role === "admin" && (
          <label className="sh-viewing">
            <span>Viewing as</span>
            <select className="input" value={viewRole} disabled={pending} onChange={(e) => startTransition(() => setPreviewAction(e.target.value))}>
              <option value="admin">{roleName("admin", organizer)}</option>
              <option value="assistant">{roleName("assistant", organizer)}</option>
              <option value="player">{roleName("player", organizer)}</option>
            </select>
          </label>
        )}
        <button type="button" className="sh-panel-link" disabled={pending} onClick={() => startTransition(async () => signOutAction(await releaseThisDevicesPush()))}>
          <Icon name="sign-out" /> Sign out
        </button>
      </div>
    </div>
  );
}
