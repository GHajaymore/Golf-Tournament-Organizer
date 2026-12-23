"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { leaveOrganization } from "@/app/actions/organization";
import { CHOOSE_WHO_TAKES_THEM, NOBODY_TO_TAKE_THEM, onlyOrganizerWords } from "@/lib/domain/staff-leaving";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";

/**
 * "Leave this club", on Your account (2026-10-11).
 *
 * Somebody added as staff is staff at once — there is no invitation to accept
 * — so this is where they decline. Two presses, like every control that takes
 * something away. The club's only Commissioner is told why they cannot go
 * instead of being offered a button that would refuse.
 *
 * THE WORDS ARE FOR EVERYBODY ON THE LIST (2026-10-12). This read "Clubs you
 * help run … your staff role" to all of them, and most of the people on a
 * club's list are its Members and Guests, who run nothing: only a Commissioner
 * or an Admin has organizer rights (`orgRoleGrantsAdmin`). The role is named
 * beside each club; the sentence above them is true of all four.
 */
export function LeaveClub({
  clubs,
}: {
  clubs: Array<{
    organizationId: string;
    name: string;
    roleName: string;
    onlyOwner: boolean;
    /** Events of this club nobody else organizes, by name, and who may take them (`staffClubsOf`). */
    alone: string[];
    takers: Array<{ memberId: string; name: string }>;
  }>;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  /** The club whose events are being handed over before leaving it, and who takes them. */
  const [handing, setHanding] = useState<{ organizationId: string; heir: string } | null>(null);

  const leave = (organizationId: string, heirMemberId?: string) => {
    setError("");
    startTransition(async () => {
      const res = await leaveOrganization(organizationId, heirMemberId);
      if (!res.ok) setError(res.error ?? "Couldn't do that just now.");
      else router.refresh();
    });
  };

  return (
    <section className="card elev-sm" style={{ gap: 10 }}>
      <h2 className="card-title" style={{ fontSize: 15 }}>Your clubs</h2>
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
        A club adds people by email address, so you may be on a list you did not ask to join. Leaving takes you off
        that club&rsquo;s list, and you stop running any of its events. Tournaments you entered and your results stay as
        they are.
      </p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
        {clubs.map((c) => (
          <li key={c.organizationId} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 14, minWidth: 0 }}>
              <strong>{c.name}</strong> <span className="text-muted">&middot; {c.roleName}</span>
            </span>
            {c.onlyOwner ? (
              <span className="text-muted" style={{ fontSize: 13 }}>
                You are its only Commissioner, so you can&rsquo;t leave it.
              </span>
            ) : c.alone.length > 0 && handing?.organizationId !== c.organizationId ? (
              <button
                type="button"
                className="btn btn-secondary"
                title={`Come off the list at ${c.name}`}
                disabled={pending}
                onClick={() => setHanding({ organizationId: c.organizationId, heir: "" })}
              >
                <Icon name="sign-out" /> Leave this club
              </button>
            ) : c.alone.length > 0 ? (
              /* NOBODY LEAVES AN EVENT WITHOUT AN ORGANIZER (14 Dec 2026): the events are named, and leaving hands them over in
                 the same press. The server refuses the same case in the same words. */
              <div style={{ flex: "1 1 100%", display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
                <p id={`take-${c.organizationId}`} style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
                  {onlyOrganizerWords(c.alone)} {c.takers.length > 0 ? CHOOSE_WHO_TAKES_THEM : NOBODY_TO_TAKE_THEM}
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {c.takers.length > 0 && (
                    <>
                      <select
                        className="input"
                        aria-labelledby={`take-${c.organizationId}`}
                        style={{ width: "auto", minWidth: 0, maxWidth: "100%" }}
                        value={handing!.heir}
                        disabled={pending}
                        onChange={(e) => setHanding({ organizationId: c.organizationId, heir: e.target.value })}
                      >
                        <option value="">Choose who</option>
                        {c.takers.map((t) => (
                          <option key={t.memberId} value={t.memberId}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn"
                        style={{ color: "var(--color-danger)" }}
                        disabled={pending || !handing!.heir}
                        onClick={() => leave(c.organizationId, handing!.heir)}
                      >
                        Leave and hand over
                      </button>
                    </>
                  )}
                  <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => setHanding(null)}>
                    Keep
                  </button>
                </div>
              </div>
            ) : (
              <ConfirmButton
                onConfirm={() => leave(c.organizationId)}
                label="Leave this club"
                confirmLabel={`Leave ${c.name}`}
                saysAName
                title={`Come off the list at ${c.name}`}
                icon="sign-out"
                className="btn btn-secondary"
                disabled={pending}
                note="You can be added again."
              />
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" style={{ margin: 0, fontSize: 13, color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
    </section>
  );
}
