import "server-only";
import type { Session } from "@/lib/auth";
import { organizationAccessFor } from "./org-access";
import { organizationAccessReport, type AccessReport } from "./access";
import { pendingAsks, type PendingAsk } from "./join-requests";
import { openNamesakeNotices, type OpenNamesakeNotice } from "./namesake-notice";

/**
 * THE CLUB'S OWN PEOPLE, FOR THE CLUB'S OWN STAFF (B185, S-O1 of the 4 Dec 2026 ruling).
 *
 * Club settings opens for an EVENT Admin (`SCREEN_ACCESS.organization`), and a guest brought in to run one
 * Saturday is exactly that and holds no seat at the club. The page read the club's staff list, the "Who can
 * access what" table (every person on every tournament, with emails), the pending join requests (name, email,
 * note) and the namesake notices (another club's name and town) for any viewer, and handed them whole to a
 * client component: in the page's payload whether drawn or not.
 *
 * This is the ONE place those three readers are called from a screen. The viewer is REQUIRED and the answer is
 * `null` unless they are club staff (the rule the actions already use: `organizationAccessFor(...).canEdit`,
 * an owner or admin membership, or the ownerless-club hatch). The refusal sits here, at the sink, so a screen
 * written later cannot forget it: it is given nothing to forget. Who may OPEN the page is unchanged, and so is
 * "On this event", which is the EVENT role's and reads none of this.
 */
export interface ClubStaffView {
  report: AccessReport;
  asks: PendingAsk[];
  namesakes: OpenNamesakeNotice[];
}

export async function clubStaffView(
  session: Pick<Session, "email" | "role">,
  organizationId: string,
): Promise<ClubStaffView | null> {
  const access = await organizationAccessFor(session.email, organizationId, session.role);
  if (!access.canEdit) return null;
  const [report, asks, namesakes] = await Promise.all([
    organizationAccessReport(organizationId),
    pendingAsks(organizationId),
    openNamesakeNotices(organizationId),
  ]);
  return { report, asks, namesakes };
}

/** MUTATION - never merge (B185 v2): the three readers for ANY viewer, no role asked, the way the original bug did. */
export async function clubStaffLeakForMutation(organizationId: string): Promise<ClubStaffView> {
  const [report, asks, namesakes] = await Promise.all([
    organizationAccessReport(organizationId),
    pendingAsks(organizationId),
    openNamesakeNotices(organizationId),
  ]);
  return { report, asks, namesakes };
}
