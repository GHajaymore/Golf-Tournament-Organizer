import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readSource } from "./source";

/**
 * THE UNDER-10 HINT IS ON EVERY FORM THAT CREATES A PASSWORD (Ajay's August
 * ask: a hint when a password is under 10 characters, on sign-up and reset).
 *
 * `passwordHint` itself is pinned in `domain/__tests__/password.test.ts`. What
 * nothing pinned was the WIRING: that the sign-up form, the claim form ("Set
 * your password" for an invited address) and the reset form each put the
 * hint on the screen. A form that dropped it would keep every domain test
 * green and leave a person with a dead button and no reason.
 *
 * The node environment has no DOM to type into, so a typed password is stood in
 * for by seeding the component's own `useState` by call order (the order is
 * stated beside each seed, and a CONTROL proves the seed took). The same three
 * forms are TYPED into, in a browser, by `e2e/the-password-hint-is-on-every-form.spec.ts`.
 */

// A seed per useState call, by the order the component makes them. Reset on every render.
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
import { ResetPasswordForm } from "@/components/ResetPasswordForm";

const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const render = (el: React.ReactElement, seed: Record<number, unknown> = {}) => {
  seeds = seed;
  calls = 0;
  return renderToStaticMarkup(el);
};

// LoginPanel's useState order: 0 mode, 1 extra, 2 email, 3 password, 4 name.
const PASSWORD = 3;

beforeEach(() => {
  seeds = {};
  calls = 0;
});

describe("sign-up", () => {
  it("says the rule before anything is typed", () => {
    const html = render(<LoginPanel initialMode="signup" autoFocusFields={false} />);
    expect(html).toContain('id="login-password-hint"');
    expect(plain(html)).toContain("At least 10 characters");
  });

  it("counts down while a short password is typed", () => {
    const html = render(<LoginPanel initialMode="signup" autoFocusFields={false} />, { [PASSWORD]: "abcdef" });
    expect(plain(html)).toContain("4 more characters");
  });

  it("CONTROL: logging in states no rule (the rule belongs to a password being created)", () => {
    const html = render(<LoginPanel initialMode="login" autoFocusFields={false} />, { [PASSWORD]: "abcdef" });
    expect(html).not.toContain("login-password-hint");
    expect(plain(html)).not.toContain("more characters");
  });
});

describe("the invited person's first password (claim)", () => {
  it("counts down on the claim form", () => {
    const html = render(<LoginPanel initialMode="login" autoFocusFields={false} />, { 1: "claim", [PASSWORD]: "abcdefghi" });
    // CONTROL: the seed reached the claim form and not some other screen.
    expect(plain(html)).toContain("Set your password");
    expect(html).toContain('id="claim-password-hint"');
    expect(plain(html)).toContain("1 more character");
    expect(plain(html)).not.toContain("1 more characters");
  });
});

describe("reset", () => {
  it("says the rule before anything is typed", () => {
    expect(plain(render(<ResetPasswordForm token="zz-token" />))).toContain("At least 10 characters");
  });

  it("counts down while a short password is typed (useState 0 is the new password)", () => {
    const html = render(<ResetPasswordForm token="zz-token" />, { 0: "abcd" });
    expect(html).toContain('id="password-hint"');
    expect(plain(html)).toContain("6 more characters");
  });
});

describe("a form that forgets it is caught", () => {
  it("each of the three files asks passwordHint, in code and not in a comment", () => {
    const login = readSource("src/components/LoginPanel.tsx");
    const reset = readSource("src/components/ResetPasswordForm.tsx");
    expect((login.match(/passwordHint\(password,/g) ?? []).length, "sign-up and claim").toBe(2);
    expect(reset).toMatch(/passwordHint\(password\)/);
  });
});
