import Link from "@/components/RoomLink";
import { putRightHref } from "@/lib/domain/course-put-right";
import { chooseItsCourse, scoredWithNoCourse, scoresNeedACourse } from "@/lib/domain/round-without-a-course";

/** What Score entry is told of a round with no course (`roundWithNoCourse`): plain facts, so a client screen can hold them. */
export interface RoundNeedingCourse {
  stageId: string;
  round: string;
  scored: boolean;
  gross: boolean;
  /** What is wrong with a round that has scores, as Home and Rounds & formats say it (`RoundToPutRight.said`). */
  said?: string;
}

/**
 * NO COURSE HAS BEEN CHOSEN FOR THIS ROUND, said on Score entry (the golf ruling, 19 Dec 2026).
 *
 * Before the first score it says why scores cannot go in, and whoever runs the tournament is one press from choosing. Once there are
 * scores the round goes on taking them and only its own staff are told: a player can do nothing about it. `role="status"`, not an
 * alert: nothing was pressed.
 */
export function RoundNeedsCourse({ needs, isStaff }: { needs: RoundNeedingCourse | null; isStaff: boolean }) {
  if (!needs || (needs.scored && !isStaff)) return null;
  return (
    <section aria-label={`${needs.round} has no course`} role="status" className="card elev-sm" style={{ gap: 10, marginBottom: 12, minWidth: 0 }}>
      <p style={{ fontSize: 15, lineHeight: 1.5, margin: 0, color: "var(--color-text)", overflowWrap: "anywhere" }}>
        {needs.scored ? (needs.said ?? scoredWithNoCourse(needs.round, needs.gross)) : scoresNeedACourse(needs.round, isStaff ? "staff" : "player")}
      </p>
      {isStaff && (
        <Link href={needs.scored ? putRightHref(needs.stageId) : `/stages?round=${encodeURIComponent(needs.stageId)}`} className="btn btn-primary" style={{ alignSelf: "flex-start", minHeight: 48 }}>
          {chooseItsCourse(needs.round)}
        </Link>
      )}
    </section>
  );
}
