import Link from "next/link";
import { requireSession } from "@/lib/page-helpers";
import { signOutAction, signOutEverywhereAction } from "@/app/actions/auth";
import { NOINDEX } from "@/lib/site";
import { LOGO_SIZE } from "@/components/Logo";
import { Lockup } from "@/components/Lockup";
import { Icon } from "@/components/Icon";
import { DeleteAccount } from "@/components/DeleteAccount";
import { PushEndpointField } from "@/components/PushEndpointField";
import { SendResetLink } from "@/components/SendResetLink";
import { soleOwnedClubs } from "@/lib/services/account-deletion";
import { staffClubsOf } from "@/lib/services/staff-seen";
import { orgRoleName } from "@/lib/roles";
import { LeaveClub } from "@/components/LeaveClub";
import { SUPPORT_EMAIL } from "@/lib/contact";

// Behind a session, and about one person.
export const metadata = { title: "Your account", robots: NOINDEX };

/**
 * YOUR ACCOUNT (2026-10-03).
 *
 * There was no page about the person at all — only about their clubs and
 * tournaments — so there was nowhere to delete an account from. Standalone,
 * like `/choose`, because organizers and players both reach it, and neither
 * shell is the other's. It says who is signed in, sends a new-password link by
 * the same reset email the sign-in page uses, and holds the deletion.
 *
 * And, since 2026-10-11, it ends every sign-in at once. The Sign out at the top
 * is this browser's; "Sign out everywhere" is for the device somebody is NOT
 * holding — see `signOutEverywhereAction`.
 */
export default async function AccountPage() {
  const session = await requireSession();
  const soleOwnerOf = await soleOwnedClubs(session.userId);
  // The clubs that have this person on their staff — added, never asked, so
  // this page is where they may decline (`leaveOrganization`).
  const staffAt = (await staffClubsOf(session.userId)).map((c) => ({ ...c, roleName: orgRoleName(c.role) }));

  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "64px 16px",
        background: "var(--color-bg)",
        color: "var(--color-text)",
      }}
    >
      <div style={{ width: "min(640px, 100%)", display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
          <Lockup size={LOGO_SIZE.md} />
          <form action={signOutAction}>
            {/* This phone's alerts leave with the person signing out (safety sweep G-4). */}
            <PushEndpointField />
            <button type="submit" className="btn btn-secondary" style={{ fontSize: 12 }}>
              <Icon name="sign-out" /> Sign out
            </button>
          </form>
        </div>

        <div>
          <div className="page-kicker">Signed in as {session.name}</div>
          <h1 style={{ fontSize: 32, margin: "8px 0 4px" }}>Your account</h1>
          <p className="text-muted" style={{ fontSize: 14, margin: 0 }}>{session.email}</p>
        </div>

        <section className="card elev-sm" style={{ gap: 8 }}>
          <h2 className="card-title" style={{ fontSize: 15 }}>Password</h2>
          <SendResetLink email={session.email} />
        </section>

        {/* Signed in somewhere you no longer are (2026-10-11). A plain form, so it
            works on a page whose script has not arrived. Not a two-press
            control: nothing is destroyed, and the way back is to sign in. */}
        <section className="card elev-sm" style={{ gap: 8 }}>
          <h2 className="card-title" style={{ fontSize: 15 }}>Other devices</h2>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
            Still signed in on a phone you no longer have, or a computer at the club? This signs you out
            on every device, this one included, and turns off your alerts on all of them. Your password stays
            the same, so you can sign straight back in.
          </p>
          <form action={signOutEverywhereAction}>
            <button type="submit" className="btn btn-secondary">
              <Icon name="sign-out" /> Sign out everywhere
            </button>
          </form>
        </section>

        {/* B41 (decision A9): somebody stuck on their own account has a person to write to,
            from the page about them. The address is `SUPPORT_EMAIL`, written once. */}
        <section className="card elev-sm" style={{ gap: 8 }}>
          <h2 className="card-title" style={{ fontSize: 15 }}>Need a hand?</h2>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
            Stuck on something, or something not right? Write to us and a person will help.
          </p>
          <p style={{ margin: 0 }}>
            <a href={`mailto:${SUPPORT_EMAIL}?subject=Help`} className="btn btn-secondary">
              Contact support
            </a>
          </p>
        </section>

        {staffAt.length > 0 && <LeaveClub clubs={staffAt} />}

        <DeleteAccount email={session.email} soleOwnerOf={soleOwnerOf} />

        <p style={{ margin: 0 }}>
          <Link href="/choose" className="btn btn-secondary">
            <Icon name="arrow-left" /> Back to your tournaments
          </Link>
        </p>
      </div>
    </main>
  );
}
