import Link from "@/components/RoomLink";
import type { ReactNode } from "react";
import { signOutAction } from "@/app/actions/auth";
import type { OrgSetupState } from "@/lib/domain/org-setup";
import { Icon } from "./Icon";
import { Lockup } from "./Lockup";
import { OrgSetupChecklist } from "./OrgSetupChecklist";
import { PushEndpointField } from "./PushEndpointField";
import { RoundGoneOnPhone } from "./RoundGoneOnPhone";

/** THE ONE WAY OUT of `/choose`, in either look: the bar's Sign out and the one after "Not you?" are this form and no other. */
export function SignOut({ size }: { size?: number }) {
  return (
    <form action={signOutAction}>
      {/* This phone's alerts leave with the person signing out (safety sweep G-4). */}
      <PushEndpointField />
      <button type="submit" className="btn btn-secondary" style={size ? { fontSize: size } : undefined}>
        <Icon name="sign-out" /> Sign out
      </button>
    </form>
  );
}

/**
 * THE CLUB HOME IN THE NEW LOOK (page 87), dressed by `club-home.css`. The page hands it today's own parts (the notices, the
 * list, the create), so every rule, count and action is the one `/choose` has. NOTHING ABOVE THE ROWS ARRIVES LATE: what this
 * phone alone knows (a round deleted under it) is read after the page is live, so it stands last, and the create opens beneath
 * its own row. With no events the create stands open where the list would be, and is the screen's one filled press.
 */
export function ClubHome({ greeting, name, notices, setup, count, list, create }: { greeting: { title: string; line: string }; name: string; notices: ReactNode; setup: OrgSetupState | null; count: number; list: ReactNode; create: ReactNode }) {
  const club = setup && <OrgSetupChecklist state={setup} currentPath="/choose" fold />;
  return (
    <main className="ch">
      <header className="ch-bar">
        <Lockup />
        <details>
          <summary aria-label="Your account and sign out"><Icon name="caret-down" /></summary>
          <div className="ch-menu">
            <Link href="/account">Your account</Link>
            <SignOut />
          </div>
        </details>
      </header>
      <h1>{greeting.title}</h1>
      <p className="text-muted">{greeting.line}</p>
      <div className="ch-you">Signed in as {name}. Not you? <SignOut /></div>
      <div className="ch-notices">{notices}</div>
      {count === 0 ? create : club}
      {count > 0 && <h2>Your events ({count})</h2>}
      {count > 0 && list}
      {count === 0 ? club : <details className="ch-new"><summary>New event</summary>{create}</details>}
      <Link href="/me/events" className="ch-row">Events you play in</Link>
      <Link href="/match/new" className="ch-row">Just playing a round?</Link>
      {count === 0 && <Link href="/play" className="ch-row">Enter a round code</Link>}
      <RoundGoneOnPhone />
    </main>
  );
}
