import { describe, it, expect } from "vitest";
import { SIGN_IN_LIMIT_SECONDS, sessionSecondsFor } from "@/lib/domain/session-token";
import { readSource } from "./source";

/**
 * The privacy page's Cookies part says what the sign-in cookie holds and how long it lasts (2026-12-20). The page is prose,
 * so nothing else fails when a length changes: the days are worked out here from the one place they are written, and the
 * page has to say the same ones. It also says what the cookie holds, which is the account and two times.
 */
const DAY = 86_400;
const IN_WORDS: Record<number, string> = { 7: "seven" };
const said = (days: number) => IN_WORDS[days] ?? String(days);

const page = readSource("src/app/privacy/page.tsx").replace(/\s+/g, " ");
const from = page.indexOf('<Section title="Cookies">');
const cookies = page.slice(from, page.indexOf("</Section>", from));

describe("the privacy page's Cookies part", () => {
  it("is found, and is the one about the sign-in (the control)", () => {
    expect(from).toBeGreaterThan(-1);
    expect(cookies).toContain("One cookie signs you in and keeps you signed in");
    expect(cookies).toContain("They are not used to track you between sites or to build a profile.");
  });

  it("says how long a sign-in lasts, for a player, for staff and at most", () => {
    const player = said(sessionSecondsFor({ staff: false }) / DAY);
    const staff = said(sessionSecondsFor({ staff: true }) / DAY);
    const most = said(SIGN_IN_LIMIT_SECONDS / DAY);
    expect(cookies).toContain(`for ${player} days if you play, renewed as you use the app`);
    expect(cookies).toContain(`for ${staff} days if you help run a club or an event`);
    expect(cookies).toContain(`After ${most} days everybody is asked to sign in again.`);
  });

  it("says what the cookies hold: the account and two times, and the tournament that is open", () => {
    expect(cookies).toContain(
      "a signed reference to your account, when you signed in and when that was last renewed, and nothing else.",
    );
    expect(cookies).toContain("Another cookie remembers which tournament you had open");
    expect(cookies).not.toContain("reference to your account and nothing else");
  });
});
