import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";
import { eventZone } from "../domain/club-clock";

/**
 * THE TOURNAMENT'S DAY IS THE VENUE'S (P25, 2026-12-05).
 *
 * An away tournament keeps the clock of the place it is played (`Event.timeZone`), and the ONE resolver is
 * `eventZone` (`domain/club-clock.ts`), read through `zoneOfEvent` (`services/club-clock.ts`). A reader that takes
 * the club's zone straight off the event's organization (`event.organization?.timeZone`) answers an event-scoped
 * question ("is Round 1 today", "has the group teed off", "have entries closed") on the wrong clock for exactly the
 * tournaments that matter here, and every test that runs the club and the venue in one zone stays green.
 *
 * So no file outside the rule reads the club's zone off an `organization` for an event-scoped decision. Club-level
 * readers (a club calendar's header, an archive's "until", a course card's "checked on", the day a tournament was
 * created) say so below, with the reason, and the list is held to the source both ways: a file that no longer reads
 * it is taken off, a new one has to be put on with its reason.
 *
 * What it cannot see: a reader that selects the club's zone into a variable of another name. The audit
 * (`an-away-tournament-keeps-the-venues-clock.audit.test.ts`) holds the VALUE.
 */

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(process.cwd(), dir))) {
    if (name === "node_modules" || name.startsWith(".") || name === "__tests__") continue;
    const path = `${dir}/${name}`;
    if (statSync(join(process.cwd(), path)).isDirectory()) filesUnder(path, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

/** The club's zone read off an organization hanging from something (an event, a course), or the club-only reader. */
const READS_THE_CLUBS_ZONE = (code: string) => /\borganization\??\.timeZone\b/.test(code) || /\bzoneOfOrganization\(/.test(code);

/** The rule itself: where the club's zone is turned into the tournament's. */
const THE_RULE = ["src/lib/domain/club-clock.ts", "src/lib/services/club-clock.ts"];

/** Readers that are about the CLUB (or, for two, owed), and why. */
const CLUB_LEVEL: Record<string, string> = {
  "src/app/(app)/layout.tsx": "the club-clock adopter: a club with no zone takes its organizer's (a club fact, `adoptClubTimeZone`)",
  "src/app/actions/tournament.ts": "copy last event: the copy is made today at the club and its first day is checked against the club's today (the copy has no venue zone, `NOT_CLONED_EVENT_FIELDS.timeZone`)",
  "src/app/match/new/page.tsx": "a course card's \"checked on\" day, written the club's way (a club-level fact about a course)",
  "src/lib/domain/tournament-name.ts": "the day a tournament was CREATED, at the club that created it (`createdWords`)",
  "src/lib/services/club-archive.ts": "an archive's \"until\" and \"lapsed\" days are the club's subscription's, not a tournament's",
  "src/lib/services/courses.ts": "a course card's \"checked on\" day, in the club's words (the course belongs to the club)",
  "src/lib/services/owner-clock.ts": "the platform owner's console clock: the owner's first club, a person's zone and no tournament",
  "src/lib/services/club-events.ts": "owed after P26 (club-events.ts held): :391 `clubDay(event.organization?.timeZone)` and :524 `zoneOf` are event-scoped and belong on `eventZone`",
  "src/lib/services/registration.ts": "owed after P26 (registration.ts held): :94 `clubDay(event.organization?.timeZone)` is the day entries close, an event-scoped decision that belongs on `eventZone`",
};

describe("the tournament's day is the venue's", () => {
  const files = filesUnder("src");

  it("CONTROL: the sweep sees the spelling it is looking for, and not the resolver", () => {
    expect(files.length).toBeGreaterThan(400);
    expect(READS_THE_CLUBS_ZONE("const clubNow = clubDay(event.organization?.timeZone);")).toBe(true);
    expect(READS_THE_CLUBS_ZONE("const z = await zoneOfOrganization(event.organizationId);")).toBe(true);
    expect(READS_THE_CLUBS_ZONE("const clubNow = clubDay(eventZone(event));")).toBe(false);
    expect(READS_THE_CLUBS_ZONE("select: { timeZone: true, organization: { select: { timeZone: true } } }")).toBe(false);
    expect(readSource("src/lib/services/club-clock.ts")).toContain("eventZone(event)");
  });

  it("no event-scoped reader asks the club's zone instead of the tournament's", () => {
    const readers = files.filter((f) => !THE_RULE.includes(f) && READS_THE_CLUBS_ZONE(readSource(f)));
    const unlisted = readers.filter((f) => !(f in CLUB_LEVEL));
    expect(unlisted, "ask `eventZone(event)` (domain) or `zoneOfEvent(eventId)` (services); if the question is the CLUB's, list the file in CLUB_LEVEL with the reason").toEqual([]);
  });

  it("the list names only files that still read it", () => {
    const stale = Object.keys(CLUB_LEVEL).filter((f) => !READS_THE_CLUBS_ZONE(readSource(f)));
    expect(stale, "no longer reads the club's zone off an organization: take it off the list").toEqual([]);
  });
});

describe("eventZone", () => {
  const club = { timeZone: "America/New_York" };

  it("is the venue's when the tournament names one", () => {
    expect(eventZone({ timeZone: "Europe/London", organization: club })).toBe("Europe/London");
  });

  it("is the club's when the tournament says nothing", () => {
    expect(eventZone({ timeZone: "", organization: club })).toBe("America/New_York");
    expect(eventZone({ organization: club })).toBe("America/New_York");
    expect(eventZone({ timeZone: null, organization: club })).toBe("America/New_York");
  });

  it("falls through to the club's for a stored value that is not a zone", () => {
    expect(eventZone({ timeZone: "Mars/Olympus_Mons", organization: club })).toBe("America/New_York");
  });

  it("is \"\" (the server's day) when neither has said", () => {
    expect(eventZone({ timeZone: "", organization: { timeZone: "" } })).toBe("");
    expect(eventZone({ timeZone: "", organization: null })).toBe("");
    expect(eventZone({})).toBe("");
  });

  it("the venue's day is not the club's: one instant, two calendars", () => {
    // 23:30 UTC on 14 May is the 15th in Tokyo and still the 14th in New York.
    const at = new Date("2026-05-14T23:30:00Z");
    const fmt = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(at);
    expect(fmt(eventZone({ timeZone: "Asia/Tokyo", organization: club }))).toBe("2026-05-15");
    expect(fmt(eventZone({ timeZone: "", organization: club }))).toBe("2026-05-14");
  });
});
