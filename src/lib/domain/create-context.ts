import type { GolfRegister } from "./golf-terms";
import type { CreateCourse } from "./create-answers";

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
  /** Every course of the club, by name: what "two or more courses" is chosen from. */
  courses: CreateCourse[];
  plan: string;
  termsApply: boolean;
}
