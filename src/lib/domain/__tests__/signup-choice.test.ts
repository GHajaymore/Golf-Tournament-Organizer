import { describe, it, expect } from "vitest";
import { ORG_KINDS, isOrgKind } from "../org-profile";
import { SIGNUP_PLAYER, SIGNUP_PLAYER_WORDS, isSignUpAnswer, nextAfterSignUp, playerLanding } from "../signup-choice";

/**
 * "I PLAY, I DON'T RUN A CLUB OR LEAGUE" (19 Dec 2026). Every answer to the
 * sign-up question made a club, so a golfer who only wanted to play had to
 * claim one. What the fourth answer means, and where the person lands.
 */
describe("the answers the sign-up question takes", () => {
  it("takes I play, and every kind of club as before", () => {
    expect(isSignUpAnswer(SIGNUP_PLAYER)).toBe(true);
    expect(ORG_KINDS.length).toBeGreaterThan(2);
    for (const kind of ORG_KINDS) expect(isSignUpAnswer(kind), kind).toBe(true);
  });

  it("is not a kind of club, which is what keeps one from being made", () => {
    expect(isOrgKind(SIGNUP_PLAYER)).toBe(false);
  });

  it("refuses anything else a caller may send", () => {
    for (const v of ["", "Player", "player ", "admin", undefined, null, 1, {}, ["player"]]) expect(isSignUpAnswer(v), JSON.stringify(v)).toBe(false);
  });

  it("says what it does not do", () => {
    expect(SIGNUP_PLAYER_WORDS.label).toBe("I play, I don't run a club or league");
    expect(SIGNUP_PLAYER_WORDS.help).toContain("No club is made");
  });
});

describe("where a sign-up heads once the code is typed", () => {
  it("a player heads for the player app", () => {
    expect(nextAfterSignUp(SIGNUP_PLAYER, undefined)).toBe("/me");
    expect(nextAfterSignUp(SIGNUP_PLAYER, "/me/card")).toBe("/me/card");
  });

  it("not to an organizer's screen, nor off the site", () => {
    for (const next of ["/dashboard", "/menu", "//evil.example/me", "https://evil.example/me", "/me\\..\\x"]) {
      expect(nextAfterSignUp(SIGNUP_PLAYER, next), next).toBe("/me");
    }
  });

  it("CONTROL: everybody else goes where they were already going", () => {
    for (const answer of [...ORG_KINDS, undefined, null, ""]) {
      expect(nextAfterSignUp(answer, undefined)).toBeNull();
      expect(nextAfterSignUp(answer, "/prizes")).toBe("/prizes");
    }
  });
});

describe("the choose screen, for somebody on their way to the player app", () => {
  const person = { next: "/me", tournaments: 0, runsAClub: false, stay: false, somethingToTell: false };

  it("sends somebody in nothing, who runs nothing, to their Events", () => {
    for (const next of ["/me", "/me/card", "/me?from=receipt", "/me/events"]) expect(playerLanding({ ...person, next }), next).toBe("/me/events");
  });

  it("CONTROL: every other person sees the choose screen, each for one reason", () => {
    const others = {
      "in a tournament": { tournaments: 1 },
      "runs a club": { runsAClub: true },
      "asked to stay": { stay: true },
      "their tournament has gone, and is told so": { somethingToTell: true },
      "a plain sign-in": { next: undefined },
      "heading for an organizer's screen": { next: "/dashboard" },
      "a path that only starts like it": { next: "/menu" },
      "another site": { next: "//evil.example/me" },
    };
    for (const [who, change] of Object.entries(others)) expect(playerLanding({ ...person, ...change }), who).toBeNull();
  });
});
