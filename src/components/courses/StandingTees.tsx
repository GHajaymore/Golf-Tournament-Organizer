import { standingCourses } from "@/lib/services/standing-tees";
import { StandingTeesForm } from "./StandingTeesForm";

/**
 * THE CLUB'S STANDING TEES, on the Courses screen (RD-04): one line a course. Its own read, so the screen adds one line
 * and the library beside it is not touched. Nothing is drawn for a club with no course yet.
 */
export async function StandingTees({ organizationId, canEdit }: { organizationId: string; canEdit: boolean }) {
  const courses = await standingCourses(organizationId);
  if (courses.length === 0) return null;
  return (
    <section className="card elev-sm" aria-labelledby="standing-tees-title" style={{ marginTop: 18, gap: 12 }}>
      <div>
        <h2 id="standing-tees-title" className="card-title" style={{ fontSize: 15, margin: 0 }}>
          Tees your events start from
        </h2>
        <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }}>
          Say it once for each course. Every new event there starts from these tees, and any one event can still be changed.
        </p>
      </div>
      {courses.map((c) => (
        <StandingTeesForm key={c.id} course={c} canEdit={canEdit} />
      ))}
    </section>
  );
}
