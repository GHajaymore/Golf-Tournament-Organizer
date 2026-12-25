import { describe, it, expect, vi } from "vitest";
import { readSource } from "./source";

vi.mock("@/app/actions/register", () => ({ registerForEvent: async () => ({ ok: true }) }));

import { EVERY_PLACE_TAKEN, entryReceipt } from "@/components/RegisterClient";

/**
 * THE ENTRY FORM'S "YOU'RE IN!" LEADS A SIGNED-IN MEMBER BACK INTO THE APP.
 *
 * Walked 2026-09-27 as a member on a 393px phone: one-tap entry on Events
 * needed a mobile the club did not have, so it sent them to the public entry
 * form — which then confirmed them and stopped. No navigation on the page, and
 * inside the installed app no browser back button. It also told somebody who
 * was signed in to "use this email to sign in".
 *
 * A stranger on the public link is unchanged: no way into an app they have no
 * account for, and still told which address signs them in.
 */
describe("the confirmation after entering on the sign-up link", () => {
  it("leads a signed-in member back to their events, and does not tell them to sign in", () => {
    const r = entryReceipt({ status: "confirmed" }, "zz-Captain's Day", true);
    expect(r.heading).toBe("You're in!");
    expect(r.backToApp).toBe(true);
    expect(r.detail).toBe("You're confirmed in the field for zz-Captain's Day.");
  });

  it("leaves a stranger exactly as before (the control)", () => {
    const r = entryReceipt({ status: "confirmed" }, "zz-Captain's Day", false);
    expect(r.backToApp).toBe(false);
    expect(r.detail).toBe("You're confirmed in the field for zz-Captain's Day. Use this email to sign in.");
  });

  it("leads back from every outcome, not only a confirmed place", () => {
    for (const done of [{ status: "waitlisted" as const }, { status: "pending" as const }, { already: true }]) {
      expect(entryReceipt(done, "zz", true).backToApp).toBe(true);
    }
  });

  it("the page tells the form whether the visitor is signed in, and the link renders from it", () => {
    const page = readSource("src", "app", "register", "[token]", "page.tsx");
    expect(page).toMatch(/<RegisterClient[\s\S]*?signedIn=\{!!session\}/);
    const form = readSource("src", "components", "RegisterClient.tsx");
    expect(form).toMatch(/\{backToApp && \(\s*<a href="\/me\/events"/);
  });
});

/**
 * THE ELEVENTH ENTRANT (the first club's rehearsal, 24 Dec 2026). A free club's field holds ten whatever its secretary set, so he was told
 * "The field is full" of a field of forty with ten in it. What is true for him, and for a field that IS full, is that every place is
 * taken. Whose limit it is stays between the club and us (`placeEntry`: never a billing wall for a stranger).
 */
describe("somebody who waits is told what is true whichever limit stops them", () => {
  it("on the form, on the receipt, in the email and on the event page", () => {
    expect(EVERY_PLACE_TAKEN).toBe("Every place is taken");
    expect(entryReceipt({ status: "waitlisted" }, "zz", false).detail).toBe("Every place is taken, so you're on the waitlist. We'll be in touch if a place opens up.");
    for (const file of ["src/components/RegisterClient.tsx", "src/lib/email.ts", "src/app/live/[token]/event/page.tsx"]) {
      const code = readSource(file);
      expect(code, file).toMatch(/EVERY_PLACE_TAKEN|Every place is taken/);
      expect(code, file).not.toMatch(/field is full|field full/i);
    }
  });
});

/**
 * AND A STRANGER IS GIVEN THE WAY IN (2026-10-04).
 *
 * The note above said a stranger has "no way into an app they have no account
 * for". They do: the address they entered with is provisioned, and signing in
 * with it goes to "Set your password" (`needsClaim`). The receipt told them to
 * do that and gave them nowhere to do it — no button on a page with no
 * navigation, reached from a link the secretary texted. Walked by
 * `e2e/organizer-entry.spec.ts`.
 */
describe("a signed-out entrant is offered the sign-in", () => {
  it("on a confirmed place, a place in the queue, and an entry already made", () => {
    for (const done of [{ status: "confirmed" as const }, { status: "waitlisted" as const }, { already: true }]) {
      expect(entryReceipt(done, "zz", false).signIn).toBe(true);
    }
  });

  it("not while the entry waits on the organizer — there is nothing of theirs to see yet", () => {
    expect(entryReceipt({ status: "pending" }, "zz", false).signIn).toBe(false);
  });

  it("not to somebody already signed in, who is led back instead (the control)", () => {
    expect(entryReceipt({ status: "confirmed" }, "zz", true).signIn).toBe(false);
  });

  /**
   * WHO ENTERED ON THE LINK WAS NEVER ASKED FOR A PASSWORD (the first club's rehearsal, 24 Dec 2026). "Use this email to sign in" led to a
   * box they could not fill, "Wrong email or password", and the way out in small print under it, which nothing had told them of.
   */
  it("and told what to do with no password yet, by the name the sign-in screen gives it", () => {
    const way = "Invited, and never set a password?";
    for (const done of [{ status: "confirmed" as const }, { status: "waitlisted" as const }, { already: true }]) {
      expect(entryReceipt(done, "zz", false).noPassword).toContain(`press “${way}”`);
    }
    // The button is there under that name, and only under the refusal, which is why the line says to expect one.
    expect(readSource("src", "components", "LoginPanel.tsx")).toMatch(new RegExp(`error\\.startsWith\\("Wrong email or password"\\)[\\s\\S]*?${way.replace("?", "\\?")}`));
    expect(entryReceipt({ status: "confirmed" }, "zz", false).noPassword).toContain("When it is refused");
    // CONTROL: nothing of it where there is no sign-in to press.
    expect(entryReceipt({ status: "confirmed" }, "zz", true).noPassword).toBe("");
    expect(entryReceipt({ status: "pending" }, "zz", false).noPassword).toBe("");
    expect(readSource("src", "components", "RegisterClient.tsx")).toMatch(/\{noPassword && \(?\s*<p[^>]*>\{noPassword\}<\/p>/);
  });

  it("the button goes to the sign-in and comes back to their own screen", async () => {
    const { SIGN_IN_TO_ME } = await import("@/components/RegisterClient");
    expect(SIGN_IN_TO_ME).toBe("/?next=%2Fme#signin");
    const form = readSource("src", "components", "RegisterClient.tsx");
    expect(form).toMatch(/\{signIn && \([\s\S]*?<a href=\{SIGN_IN_TO_ME\}/);
  });
});
