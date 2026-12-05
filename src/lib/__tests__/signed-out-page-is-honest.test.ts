import { describe, it, expect, vi, beforeEach } from "vitest";
import { signedOutWords } from "@/lib/domain/signed-out-notice";
import { SIGNINS_CLOSED_NOTICE } from "@/lib/go-live";

/**
 * B47 follow-up, the two findings on /signed-out (gate 1418, R1 and R2):
 *  1. a crafted link must not tell somebody who is still signed in that they are signed out;
 *  2. opened bare while sign-ins are held, it must not say "Sign back in whenever you like".
 */
const state = vi.hoisted(() => ({ session: null as unknown, held: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => state.session }));
vi.mock("@/lib/services/signins-switch", () => ({ launchState: async () => (state.held ? "held" : "live") }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

beforeEach(() => {
  state.session = null;
  state.held = false;
});

describe("/signed-out never says signed out to somebody who is signed in", () => {
  it("sends a visitor with a live session to the front door, which sends them home", async () => {
    state.session = { userId: "zz-someone" };
    const { default: Page } = await import("@/app/signed-out/page");
    await expect(Page({ searchParams: Promise.resolve({ alerts: "left", from: "everywhere" }) })).rejects.toThrow("REDIRECT /");
  });
  it("CONTROL: with no session it renders the notice", async () => {
    const { default: Page } = await import("@/app/signed-out/page");
    await expect(Page({ searchParams: Promise.resolve({}) })).resolves.toBeTruthy();
  });
});

describe("/signed-out while sign-ins are held", () => {
  it("uses the held words and never promises a sign-in, nor says closed", () => {
    const w = signedOutWords(undefined, undefined, "held");
    expect(w.body).toContain(SIGNINS_CLOSED_NOTICE.lead);
    expect(w.body).not.toContain("whenever you like");
    expect(`${w.title} ${w.body}`.toLowerCase()).not.toContain("closed");
  });
  it("alerts=left keeps what remains on the device but uses the held words, not a sign-in", () => {
    const w = signedOutWords("left", "here", "held");
    expect(w.body).toContain("may still reach one of yours");
    expect(w.hint).toContain(SIGNINS_CLOSED_NOTICE.lead);
    expect(w.hint).toContain("paused");
    expect(w.hint).not.toMatch(/sign in/i);
    expect(`${w.title} ${w.body} ${w.hint}`.toLowerCase()).not.toContain("closed");
  });
  it("CONTROL: alerts=left live still says sign in", () => {
    expect(signedOutWords("left", "here", "live").hint).toContain("Sign in and turn alerts off");
  });
  it("CONTROL: live it still says sign back in", () => {
    expect(signedOutWords(undefined, undefined, "live").body).toContain("Sign back in whenever you like");
  });
});
