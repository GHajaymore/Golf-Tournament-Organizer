import type { GolfRegister } from "./golf-terms";
import type { CreateCourse, HomeCourse } from "./create-answers";
import type { CreateLimit } from "./create-rows";

/** What the create asks of each club the person organizes: the club's day, its words, its home course, its plan. */
export interface CreateContext {
  /** "" for somebody who runs nothing yet: the outfit about to be made. */
  organizationId: string;
  name: string;
  /** The club's today, in its own time zone (`clubToday`). */
  today: string;
  locale: string;
  register: GolfRegister;
  /** The home course, with its card's sets and the tees the club plays it from (RD-05). */
  home: CreateCourse | null;
  /** Every course of the club, by name only: what "two or more courses" is chosen from. No tees: nothing reads them here. */
  courses: HomeCourse[];
  plan: string;
  termsApply: boolean;
  /**
   * The plan's limit, asked when the screen loads: the event that is running and has used the club's allowance. Null while the club may
   * make another (or while limits are not enforced). The server's own refusal stays as the second lock.
   */
  limit?: CreateLimit | null;
}
