import { standardSettings, type EventRowsInput, type StoredEvent } from "../domain/event-rows";
import { standardTeesFor } from "../domain/standard-tees";

/** An invented one-day event at a course whose card rates two sets for men or all and one for women, for the tests of Event details. */
export const tee = (id: string, name: string, gender: string, courseRating = 71, slopeRating = 128, courseId = "c1") => ({ id, courseId, name, gender, courseRating, slopeRating });
export const CARD = [tee("blue", "Blue", "men", 73.5, 135), tee("white", "White", "any"), tee("red", "Red", "women", 70.1, 121)];
export const course = (standingTeeId: string | null = "white", tees = CARD) => ({ id: "c1", name: "Larchmere Links", standingTeeId, tees });

export const EVENT: StoredEvent = {
  name: "Autumn Medal",
  playKind: "tournament",
  startOn: "2026-12-19",
  endOn: "2026-12-19",
  dates: "Dec 19, 2026",
  datesTentative: false,
  format: "stroke",
  course: "Larchmere Links",
  courseId: "c1",
  courseMode: "fixed",
  city: "Ashford",
  address: "",
  playerCountMode: "registration",
};

/** 2 December 2026, a Wednesday: the club's day in every test. */
export const TODAY = "2026-12-02";
export const STANDARD = standardSettings("stroke", "Stroke Play (Gross)", "us", TODAY);

export const rowsInput = (over: Partial<EventRowsInput> = {}): EventRowsInput => ({
  event: EVENT,
  register: "us",
  locale: "en-US",
  today: TODAY,
  regDeadline: "2026-12-18",
  published: false,
  courses: [
    { id: "c1", name: "Larchmere Links" },
    { id: "c2", name: "Hollins Moss" },
  ],
  venueIds: ["c1"],
  homeCourseId: "c1",
  teeCourses: [course()],
  askedOf: (c) => standardTeesFor({ ...c, standingTeeId: null }),
  defaultTeeId: "white",
  keepsNoSet: false,
  onlyTeeId: null,
  teesOwed: false,
  teesDoor: null,
  playedFromDoor: null,
  settings: STANDARD,
  standard: STANDARD,
  roundFormats: ["Stroke Play (Gross)"],
  money: { localeOverride: "", currencyOverride: "", clubLocale: "en-US", clubCurrency: "USD" },
  coursesHref: "/courses",
  entriesName: "Entries",
  ...over,
});
