import { describe, it, expect } from "vitest";
import { chooseGreeting } from "../choose-greeting";
import { readSource } from "../../__tests__/source";

/**
 * The member whose tournament was removed is told so (walked 2026-09-30): a
 * Par tournament deleted on completion sent its players to "Welcome to
 * TourneyHQ — your account is ready", the greeting for somebody brand new.
 */
describe("the /choose greeting", () => {
  it("tells a member their last tournament was removed, and does not greet them as new", () => {
    const g = chooseGreeting({ tournaments: 0, lastOpenRemoved: true, clubName: null, runsAClub: false });
    expect(g.title).toBe("Welcome back");
    expect(g.line).toContain("isn’t here any more");
    expect(g.line).not.toContain("Your account is ready");
  });

  it("the removal outranks the club line — it is the thing that just happened", () => {
    expect(chooseGreeting({ tournaments: 0, lastOpenRemoved: true, clubName: "zz Heath", runsAClub: false }).title).toBe("Welcome back");
  });

  it("CONTROL: somebody new still gets the welcome", () => {
    const g = chooseGreeting({ tournaments: 0, lastOpenRemoved: false, clubName: null, runsAClub: false });
    expect(g.title).toBe("Welcome to TourneyHQ");
    expect(g.line).toContain("Your account is ready");
  });

  it("somebody who runs no club is shown the way to their events, and is still told how an invitation arrives", () => {
    const g = chooseGreeting({ tournaments: 0, lastOpenRemoved: false, clubName: null, runsAClub: false });
    expect(g.line).toContain("If an organizer has invited you");
    expect(g.line).toContain("Press See your events");
    // The button the line names is the one the screen draws.
    expect(readSource("src/app/choose/page.tsx")).toMatch(/<Icon name="calendar-check" \/> See your events/);
  });

  it("CONTROL: whoever runs a club is not sent to a button the screen does not draw for them", () => {
    const g = chooseGreeting({ tournaments: 0, lastOpenRemoved: false, clubName: null, runsAClub: true });
    expect(g.line).toContain("otherwise create your own below");
    expect(g.line).not.toContain("See your events");
  });

  it("CONTROL: a club member with nothing published is told about the club", () => {
    expect(chooseGreeting({ tournaments: 0, lastOpenRemoved: false, clubName: "zz Heath", runsAClub: false }).line).toContain("zz Heath");
  });

  it("anybody with a tournament is asked which, whatever else is true", () => {
    const g = chooseGreeting({ tournaments: 2, lastOpenRemoved: true, clubName: "zz Heath", runsAClub: false });
    expect(g.title).toBe("Which tournament?");
    expect(g.line).toBe("You have access to 2 tournaments.");
  });
});
