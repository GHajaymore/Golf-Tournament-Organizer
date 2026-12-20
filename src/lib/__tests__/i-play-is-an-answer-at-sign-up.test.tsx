import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * "I PLAY" ON THE SIGN-UP FORM (19 Dec 2026). The rule behind it is
 * `domain/signup-choice.ts`; this is the form: the answer is there, first, not
 * chosen for anybody, and a person who gives it is not asked for a discount code.
 * Pressed, in a browser, by `e2e/i-play-i-dont-run-a-club.spec.ts`.
 *
 * No DOM here, so a chosen answer is stood in for by seeding the component's
 * own `useState` by call order, as `password-hint-is-on-every-form.test.tsx` does.
 */
let seeds: Record<number, unknown> = {};
let calls = 0;
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: ((init: unknown) => {
      const i = calls++;
      return actual.useState(i in seeds ? seeds[i] : init);
    }) as typeof actual.useState,
  };
});

import { LoginPanel } from "@/components/LoginPanel";
import { SIGNUP_PLAYER, SIGNUP_PLAYER_WORDS } from "@/lib/domain/signup-choice";

const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const render = (el: React.ReactElement, seed: Record<number, unknown> = {}) => {
  seeds = seed;
  calls = 0;
  return renderToStaticMarkup(el);
};
// LoginPanel's useState order: 0 mode, 1 extra, 2 email, 3 password, 4 name, 5 kind.
const KIND = 5;
const answers = (html: string) => [...html.matchAll(/<input [^>]*type="radio"[^>]*>/g)].map((m) => m[0]);
const valueOf = (input: string) => /value="([^"]*)"/.exec(input)?.[1];

beforeEach(() => {
  seeds = {};
  calls = 0;
});

describe("the sign-up form asks how somebody will use TourneyHQ", () => {
  it("offers I play first, beside the three kinds of club, with none chosen", () => {
    const html = render(<LoginPanel initialMode="signup" autoFocusFields={false} />);
    expect(plain(html)).toContain("How will you use TourneyHQ?");
    // The line above the question is for them too, not only for a player somebody invited.
    expect(plain(html)).toContain("For organizers running events, and for people who play in them.");
    expect(plain(html)).toContain(`${SIGNUP_PLAYER_WORDS.label} ${SIGNUP_PLAYER_WORDS.help}`);
    expect(answers(html).map(valueOf)).toEqual([SIGNUP_PLAYER, "club", "community", "personal"]);
    expect(answers(html).filter((a) => /\schecked/.test(a))).toEqual([]);
  });

  it("does not ask somebody who only plays for a discount code", () => {
    const html = render(<LoginPanel initialMode="signup" autoFocusFields={false} />, { [KIND]: SIGNUP_PLAYER });
    // CONTROL: the seed took, so this is the form with "I play" chosen.
    expect(answers(html).filter((a) => /\schecked/.test(a)).map(valueOf)).toEqual([SIGNUP_PLAYER]);
    expect(plain(html)).toContain("Create account");
    expect(plain(html)).not.toMatch(/discount code/i);
  });

  it("CONTROL: somebody starting a club is still offered the discount box", () => {
    const html = render(<LoginPanel initialMode="signup" autoFocusFields={false} />, { [KIND]: "club" });
    expect(answers(html).filter((a) => /\schecked/.test(a)).map(valueOf)).toEqual(["club"]);
    expect(plain(html)).toContain("Have a discount code?");
  });

  it("is not asked where nobody can sign up: logging in, and the held front door", () => {
    for (const el of [
      <LoginPanel key="login" initialMode="login" autoFocusFields={false} />,
      <LoginPanel key="held" initialMode="signup" signupClosed autoFocusFields={false} />,
    ]) {
      const html = render(el);
      expect(html).toContain('type="password"');
      expect(answers(html)).toEqual([]);
      expect(plain(html)).not.toContain(SIGNUP_PLAYER_WORDS.label);
    }
  });
});
