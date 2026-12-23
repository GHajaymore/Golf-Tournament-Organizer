import { describe, it, expect } from "vitest";
import { wipesOnClose, golfBeganOn, closesAtFrom, closesAtOnComplete, parDeletionBegins, reopenRefusal, KEPT_AFTER_COMPLETE_DAYS, roundWindowRefusal, spanInDays, holesEntered, casualKeepRefusal, PLANS_THAT_DELETE } from "../close-terms";

describe("a Par tournament completed is kept, read-only, for 15 days (Ajay, 2026-10-21)", () => {
  const DAY = 24 * 3600 * 1000;
  // Midnight in London (UTC) d days after 1 Oct 2026, and a moment in the evening of that day: a club on UTC is the
  // control, where a club day is a London day.
  const at = (d: number) => new Date(Date.UTC(2026, 9, 1) + d * DAY);
  const evening = (d: number) => new Date(at(d).getTime() + 20 * 3600 * 1000);
  it("is fifteen days", () => expect(KEPT_AFTER_COMPLETE_DAYS).toBe(15));
  it("completed with no clock yet: kept through the whole of the fifteenth day after, gone as the sixteenth begins", () => {
    // Completed on day 3 (at 20:00): kept through day 18, deleted at the midnight that begins day 19.
    expect(closesAtOnComplete(null, "UTC", evening(3))).toEqual(at(19));
    // Completed at 00:00 that day: the same day, so the same answer (whole days, not 24-hour blocks).
    expect(closesAtOnComplete(null, "UTC", at(3))).toEqual(at(19));
  });
  it("completed the day after the golf (14-day clock running): fifteen whole days from completing", () => {
    // golf day 1 → clock begins day 15; completed day 2 → begins day 18, later than the clock
    expect(closesAtOnComplete(at(15), "UTC", evening(2))).toEqual(at(18));
  });
  it("completed late: still fifteen whole days from completing", () => {
    expect(closesAtOnComplete(at(15), "UTC", evening(13))).toEqual(at(29));
  });
  it("never earlier than a clock already running", () => {
    expect(closesAtOnComplete(at(20), "UTC", evening(1))).toEqual(at(20));
  });
  it("a club far west of London: completed 20:00 Sat 6 Feb 2027 in Pago Pago (UTC-11), gone as its Mon 22 Feb begins (11:00Z)", () => {
    // Worked by hand: 20:00 on the 6th at UTC-11 is 07:00Z on the 7th; the club's 22nd begins at 11:00Z on the 22nd.
    expect(closesAtOnComplete(null, "Pacific/Pago_Pago", new Date("2027-02-07T07:00:00Z"))).toEqual(new Date("2027-02-22T11:00:00Z"));
  });
  it("a clock stored before 22 Dec 2026, mid-day, is deleted as the club's NEXT day begins, never earlier than stored", () => {
    // 15 x 24 h after a press at 20:00 EST on Sat 13 Mar 2027: 01:00Z on 29 Mar, 21:00 on Sun 28 Mar in New York (EDT).
    expect(parDeletionBegins(new Date("2027-03-29T01:00:00Z"), "America/New_York")).toEqual(new Date("2027-03-29T04:00:00Z"));
    // A clock this file stamps is already a club's midnight, and is its own answer.
    expect(parDeletionBegins(new Date("2027-03-29T04:00:00Z"), "America/New_York")).toEqual(new Date("2027-03-29T04:00:00Z"));
    // The old London midnight of a Pago Pago tournament: 13:00 on the 19th at the club, so the 20th at its midnight.
    expect(parDeletionBegins(new Date("2027-02-20T00:00:00Z"), "Pacific/Pago_Pago")).toEqual(new Date("2027-02-20T11:00:00Z"));
  });
  it("a completed Par tournament cannot be reopened — so completing cannot be repeated to buy time", () => {
    const par = { planTermsApply: true, plan: "free", shape: "stroke", archivedAt: null };
    expect(reopenRefusal(par, "Mon 19 Oct")).not.toBeNull();
    // a paid club, a grandfathered club, and a casual round may reopen as before
    expect(reopenRefusal({ ...par, plan: "society" }, "Mon 19 Oct")).toBeNull();
    expect(reopenRefusal({ ...par, planTermsApply: false }, "Mon 19 Oct")).toBeNull();
    expect(reopenRefusal({ ...par, shape: "match" }, "Mon 19 Oct")).toBeNull();
    // a lapsed club's archived tournament follows the archive, never Par's fifteen days
    expect(reopenRefusal({ ...par, archivedAt: new Date("2026-10-01T00:00:00Z") }, "Mon 19 Oct")).toBeNull();
  });
  it("P1 (hard case, red until the cure): the refusal names the day it is DELETED, never \"until\" (Golf Product Lead, 22 Dec 2026)", () => {
    const par = { planTermsApply: true, plan: "free", shape: "stroke", archivedAt: null };
    expect(reopenRefusal(par, "Mon 19 Oct")).toBe(
      "This tournament is completed and read-only, and is deleted on Mon 19 Oct. Move to a paid plan to reopen it or keep it.",
    );
  });
});

describe("whether a casual round may be kept", () => {
  it("not on the Par terms", () => {
    expect(casualKeepRefusal({ plan: "free", planTermsApply: true })).toMatch(/kept for 24 hours/);
  });
  it("yes for a club that predates them, a paying club, or a club with no row", () => {
    expect(casualKeepRefusal({ plan: "free", planTermsApply: false })).toBeNull();
    expect(casualKeepRefusal({ plan: "society", planTermsApply: true })).toBeNull();
    expect(casualKeepRefusal(null)).toBeNull();
  });
});

describe("what counts as golf having been played", () => {
  it("any stroke on a card", () => {
    expect(holesEntered("[4,null,null]")).toBe(true);
    expect(holesEntered("[null,null]")).toBe(false);
    expect(holesEntered("[]")).toBe(false);
  });

  it("any hole of a match — which is stored as a LETTER, not a number", () => {
    // The loophole this closes: a digit test missed every match-play result.
    expect(holesEntered('["A",null]')).toBe(true);
    expect(holesEntered('[null,"H"]')).toBe(true);
    expect(holesEntered('["B"]')).toBe(true);
  });

  it("never throws on a stored value it cannot read", () => {
    expect(holesEntered("not json")).toBe(false);
    expect(holesEntered('{"a":1}')).toBe(false);
  });
});

/**
 * Which completions delete. The rule's every branch, each against the one
 * case that DOES delete, so a branch that stopped protecting shows up as a
 * true where a false belongs. The real action is exercised in
 * `free-tournament-deleted-on-close.audit.test.ts`.
 */
const NOW = new Date("2026-09-29T12:00:00Z");
const deletes = { planTermsApply: true, plan: "free", shape: "series", retainUntil: null, archivedAt: null };

describe("what completing deletes", () => {
  it("a Free tournament in a club on the published terms", () => {
    expect(wipesOnClose(deletes, NOW)).toBe(true);
  });

  it("never a club that predates the terms, or one with no subscription row at all", () => {
    expect(wipesOnClose({ ...deletes, planTermsApply: false }, NOW)).toBe(false);
    expect(wipesOnClose({ ...deletes, planTermsApply: null }, NOW)).toBe(false);
    expect(wipesOnClose({ ...deletes, planTermsApply: undefined }, NOW)).toBe(false);
  });

  it("never a plan that keeps its data", () => {
    expect(wipesOnClose({ ...deletes, plan: "society" }, NOW)).toBe(false);
    expect(wipesOnClose({ ...deletes, plan: "club" }, NOW)).toBe(false);
  });

  it("never a casual round, which has its own 24-hour expiry", () => {
    expect(wipesOnClose({ ...deletes, shape: "match" }, NOW)).toBe(false);
  });

  it("never while a hold runs — and again once it has lapsed", () => {
    expect(wipesOnClose({ ...deletes, retainUntil: new Date("2026-10-29T00:00:00Z") }, NOW)).toBe(false);
    expect(wipesOnClose({ ...deletes, retainUntil: new Date("2026-09-01T00:00:00Z") }, NOW)).toBe(true);
  });

  it("never a tournament in a lapsed paid club's archive, which keeps its own twelve months", () => {
    expect(wipesOnClose({ ...deletes, archivedAt: new Date("2026-09-01T00:00:00Z") }, NOW)).toBe(false);
  });

  it("names exactly the plans that do not keep data", () => {
    expect(PLANS_THAT_DELETE).toEqual(["free"]);
  });
});

describe("when a Par tournament's golf began", () => {
  it("is nothing while no round has come and nothing is recorded", () => {
    expect(golfBeganOn([], null, "UTC", NOW)).toBeNull();
    expect(golfBeganOn(["", "not a date"], null, "UTC", NOW)).toBeNull();
    // A round dated next week has not begun.
    expect(golfBeganOn(["2026-10-06"], null, "UTC", NOW)).toBeNull();
  });

  it("is the club's day of the earliest round whose day has come, or of the first result seen, whichever is first", () => {
    expect(golfBeganOn(["2026-09-27", "2026-09-28"], null, "UTC", NOW)).toBe("2026-09-27");
    expect(golfBeganOn(["2026-10-06"], NOW, "UTC", NOW)).toBe("2026-09-29");
    expect(golfBeganOn(["2026-09-20"], NOW, "UTC", NOW)).toBe("2026-09-20");
  });

  it("asks the CLUB whether a round's day has come: 12:00Z on 29 Sep is already the 30th in Kiritimati (UTC+14), still the 29th in Pago Pago", () => {
    expect(golfBeganOn(["2026-09-30"], null, "Pacific/Kiritimati", NOW)).toBe("2026-09-30");
    expect(golfBeganOn(["2026-09-30"], null, "Pacific/Pago_Pago", NOW)).toBeNull();
    // A result seen at 12:00Z is seen on the club's own day.
    expect(golfBeganOn([], NOW, "Pacific/Pago_Pago", NOW)).toBe("2026-09-29");
  });

  it("dates a result first seen by the 03:00Z sweep on the CLUB's day: 23:00 Tue 29 Sep in New York, already Wed 30 Sep in London", () => {
    // Worked by hand: the daily sweep runs at 03:00Z (vercel.json); New York is on EDT (UTC-4) until 1 Nov 2026, so
    // 03:00Z on the 30th is 23:00 on the 29th there. The round is undated, so only the result can start the clock.
    // Begun on the club's 29th, it is kept through the whole of 12 Oct and goes as New York's 13 Oct begins, 04:00Z.
    // Read in London, the result would be dated the 30th and the club told it goes a day later (04:00Z on 14 Oct).
    const sweep = new Date("2026-09-30T03:00:00Z");
    const began = golfBeganOn([""], sweep, "America/New_York", sweep);
    expect(began).toBe("2026-09-29");
    expect(closesAtFrom(began as string, "America/New_York")).toEqual(new Date("2026-10-13T04:00:00Z"));
  });

  it("closes as the club's fourteenth day after it began begins", () => {
    expect(closesAtFrom("2026-09-20", "UTC")).toEqual(new Date("2026-10-04T00:00:00Z"));
    // New York, first round Sat 13 Mar 2027, clocks forward on the 14th: its 27 Mar begins at 04:00Z.
    expect(closesAtFrom("2027-03-13", "America/New_York")).toEqual(new Date("2027-03-27T04:00:00Z"));
  });
});

describe("a Par tournament's rounds fall within seven days", () => {
  it("takes a weekend, a rain delay and a two-day outing", () => {
    expect(roundWindowRefusal("2026-10-04", ["2026-10-03"])).toBeNull();
    expect(roundWindowRefusal("2026-10-10", ["2026-10-03"])).toBeNull(); // exactly seven
  });

  it("refuses the eighth day, and says what a season needs, in the ruling's words (13, 14 Dec 2026)", () => {
    expect(roundWindowRefusal("2026-10-11", ["2026-10-03"])).toBe("On the Par plan a tournament's rounds fall within 7 days. A season needs a paid plan.");
    // Before the others counts as much as after them.
    expect(roundWindowRefusal("2026-09-25", ["2026-10-03"])).not.toBeNull();
  });

  it("does not refuse a round with no date, or the first date of all", () => {
    expect(roundWindowRefusal("", ["2026-10-03"])).toBeNull();
    expect(roundWindowRefusal("2026-10-03", ["", ""])).toBeNull();
  });

  it("counts the days from the first round to the last, in any order, over a month's end, leaving out the undated", () => {
    expect(spanInDays(["2026-10-03", "2026-10-10"])).toBe(7);
    expect(spanInDays(["2026-11-02", "", "2026-10-30", "2026-10-31"])).toBe(3);
    expect(spanInDays(["2026-10-03", "soon"])).toBe(0);
    expect(spanInDays([])).toBe(0);
  });
});
