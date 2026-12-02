import type { GolfRegister } from "./golf-terms";
import type { HomeCourse } from "./create-answers";

/** What the create asks of each club the person organizes: the club's day, its words, its home course, its plan. */
export interface CreateContext {
  /** "" for somebody who runs nothing yet: the outfit about to be made. */
  organizationId: string;
  name: string;
  /** The club's today, in its own time zone (`clubToday`). */
  today: string;
  locale: string;
  register: GolfRegister;
  home: HomeCourse | null;
  /** Every course of the club, by name: what "two or more courses" is chosen from. */
  courses: HomeCourse[];
  plan: string;
  termsApply: boolean;
}
