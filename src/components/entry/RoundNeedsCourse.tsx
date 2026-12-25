import Link from "@/components/RoomLink";
import { putRightHref } from "@/lib/domain/course-put-right";
import { chooseItsCourse, scoredWithNoCourse, scoresNeedACard, scoresNeedACourse } from "@/lib/domain/round-without-a-course";

/** What Score entry is told of a round with no course (`roundWithNoCourse`): plain facts, so a client screen can hold them. */
export interface RoundNeedingCourse {
  stageId: string;
  round: string;
  scored: boolean;
  gross: boolean;
  /** What is wrong with a round that has scores, as Home and Rounds & formats say it (`RoundToPutRight.said`). */
  said?: string;
  /** It has its course, and that course has no card this format can be scored on (`courseWithNoCardFor`). Never a round with scores. */
  card?: {
    course: string;
    /** Where the course library is. Null for an assistant, who has none and is told who has. */
    library: string | null;
  };
}

/**
 * NO COURSE HAS BEEN CHOSEN FOR THIS ROUND, said on Score entry (the golf ruling, 19 Dec 2026).
 *
 * Before the first score it says why scores cannot go in, and whoever runs the tournament is one press from choosing. Once there are
 * scores the round goes on taking them and only its own staff are told: a player can do nothing about it. `role="status"`, not an
 * alert: nothing was pressed.
 *
 * A course with no card its format can be scored on is said here too, in the words its first card is refused with (24 Dec 2026).
 */
export function RoundNeedsCourse({ needs, isStaff }: { needs: RoundNeedingCourse | null; isStaff: boolean }) {
  if (!needs || (needs.scored && !isStaff)) return null;
  if (needs.card) {
    const { course, library } = needs.card;
    return (
      <section aria-label={`${needs.round} has no course card`} role="status" className="card elev-sm" style={{ gap: 10, marginBottom: 12, minWidth: 0 }}>
        <p style={{ fontSize: 15, lineHeight: 1.5, margin: 0, color: "var(--color-text)", overflowWrap: "anywhere" }}>
          {scoresNeedACard(needs.round, course, !isStaff ? "player" : library === null ? "assistant" : "staff")}
        </p>
        {isStaff && library !== null && (
          <Link href={library} className="btn btn-primary" style={{ alignSelf: "flex-start", minHeight: 48 }}>
            Open the course library
          </Link>
        )}
      </section>
    );
  }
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
