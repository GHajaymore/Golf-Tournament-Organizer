"use client";
import { useTransition } from "react";
import { Icon } from "@/components/Icon";
import { setPreviewAction, signOutAction } from "@/app/actions/auth";
import { releaseThisDevicesPush } from "@/lib/push-client";
import { roleName } from "@/lib/roles";

export type Role = "admin" | "assistant" | "player";

/** Who is signed in, for the account's own lines: the desktop bar's More and the phone's. */
export interface Who {
  name: string;
  role: Role;
  viewRole: Role;
  /** The club's word for who runs it. */
  organizer: string;
}

/**
 * VIEWING AS (an Organizer only) AND SIGN OUT, written once (RD-16) for the two places that hold them: the desktop bar's More
 * (`AccountMenu`) and the phone's More sheet (`MoreSheet`). Signing out gives up this device's alerts first.
 */
export function AccountParts({ role, viewRole, organizer, row }: Omit<Who, "name"> & { /** The class of a whole-row button where it is drawn. */ row: string }) {
  const [pending, startTransition] = useTransition();
  return (
    <>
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
      <button type="button" className={row} disabled={pending} onClick={() => startTransition(async () => signOutAction(await releaseThisDevicesPush()))}>
        <Icon name="sign-out" /> Sign out
      </button>
    </>
  );
}
