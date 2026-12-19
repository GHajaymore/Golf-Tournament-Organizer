"use server";
import { revalidatePath } from "next/cache";
import { COURSE_KEEPER_WORDS } from "@/lib/domain/course-words";
import { organizationAccess } from "@/lib/services/org-access";
import { sessionOrRefusal } from "@/lib/services/shown-event";
import { keepStandingTees } from "@/lib/services/standing-tees";

/**
 * "WHICH TEES DO YOUR MEN PLAY FROM?", answered once for a course (RD-04).
 *
 * It changes what the club holds, so it asks what every change to the club's courses asks (`requireCourseKeeper("change")`
 * in `courses.ts`): the open tournament's admin, and `canEdit` of the club. No archive check: no tournament reads this
 * once it has been made, so nothing of an archived one can move. `teeId` null puts the question back to "not chosen".
 *
 * A `"use server"` export is a public endpoint, so both arguments are checked here and the rows are read with the club's id.
 */
export async function setStandingTees(courseId: string, teeId: string | null): Promise<{ ok: boolean; error?: string }> {
  const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
  if (!isId(courseId) || (teeId !== null && !isId(teeId))) return { ok: false, error: "Those tees could not be read. Choose them again." };

  const press = await sessionOrRefusal();
  if ("refused" in press) return { ok: false, error: press.refused };
  const { session } = press;
  if (!session) throw new Error("Not authenticated");
  if (session.eventId && session.role !== "admin") return { ok: false, error: COURSE_KEEPER_WORDS };
  const access = await organizationAccess(session);
  if (!access?.canEdit) return { ok: false, error: COURSE_KEEPER_WORDS };

  const refused = await keepStandingTees(access.organizationId, courseId, teeId);
  if (refused) return { ok: false, error: refused };
  revalidatePath("/", "layout");
  return { ok: true };
}
