import { vi } from "vitest";

/**
 * No unit test may hold the real GolfCourseAPI key (50 free searches a day, for the whole app).
 *
 * Set to an EMPTY string, not deleted: `dotenv/config` never overrides a variable that already
 * exists, but it WOULD put a deleted one back from `.env` the moment a test file imports it.
 * `golfcourseapi-live.ts` reads an empty key as "no key": silent, no request. A test that wants
 * the lookup sets a placeholder key itself and stubs `fetch`.
 */
process.env.GOLFCOURSE_API_KEY = "";

/**
 * A test that presses an action has no browser, so it is taken to be on the screen of the event its session has open
 * (`services/shown-event-header.ts`). A test of the rule itself says which event is on screen: `vi.unmock` and a `headers` of its own.
 */
vi.mock("@/lib/services/shown-event-header", () => ({ screenShows: async () => true }));
