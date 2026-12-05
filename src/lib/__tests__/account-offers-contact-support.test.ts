import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * B41 (decision A9): the account page offers "Contact support", and the address is the shared
 * constant, never a second copy of it.
 */
describe("Your account offers Contact support", () => {
  const page = readSource("src", "app", "account", "page.tsx");

  it("has the link, worded plainly", () => {
    expect(page).toContain("Contact support");
  });

  it("points at SUPPORT_EMAIL from contact.ts, not a typed address", () => {
    expect(page).toMatch(/import \{ SUPPORT_EMAIL \} from "@\/lib\/contact"/);
    expect(page).toMatch(/href=\{`mailto:\$\{SUPPORT_EMAIL\}`\}/);
    expect(page).not.toMatch(/tourneyhq\.club/);
  });
});
