import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readSource } from "./source";
import { dropGuestCode, dropOnRestore, heldGuestCode, holdGuestCode, onGuestCodeGone } from "@/lib/guest-code-memory";
import { guestPassTag } from "@/lib/domain/player-link";

/**
 * A GUEST'S CODE IN PAGE MEMORY SHOWS ONLY TO ITS OWN PASS, AND LEAVES WITH THE PERSON (Security Lead review, 9 Dec
 * 2026). `guest-code-memory.ts` outlives every soft navigation, and Forget me on this phone, Sign out and a code typed
 * at `/register` are all soft. On a shared phone a second waiting guest used to be shown the FIRST guest's code. Two
 * closures, both pinned here: the code is held beside its pass and given only to that pass; and Forget and the player
 * app's Sign out drop it before they leave. The real-row walk is `a-guest-code-is-held-for-its-own-pass.audit.test.ts`;
 * the browser walk is `e2e/a-shared-phone-never-shows-the-last-guests-code.spec.ts`.
 *
 * Break-it (seen red): make `heldGuestCode` ignore its pass; take `dropGuestCode()` out of GuestForget's press.
 */

const A = guestPassTag("pass-a", 1);
const B = guestPassTag("pass-b", 1);

describe("the code is held for its own pass", () => {
  beforeEach(() => dropGuestCode());

  it("its own pass is given the code, as often as the card asks", () => {
    holdGuestCode("K7QM-2XRA-9DTP", A);
    expect(heldGuestCode(A)).toBe("K7QM-2XRA-9DTP");
    expect(heldGuestCode(A)).toBe("K7QM-2XRA-9DTP");
  });

  it("another pass is given nothing, and the code is dropped there", () => {
    holdGuestCode("K7QM-2XRA-9DTP", A);
    expect(heldGuestCode(B)).toBeNull();
    expect(heldGuestCode(A), "never kept for later once a wrong pass has asked").toBeNull();
  });

  it("no viewer pass, nothing; a new link (version) is another pass", () => {
    holdGuestCode("K7QM-2XRA-9DTP", A);
    expect(heldGuestCode(null)).toBeNull();
    holdGuestCode("K7QM-2XRA-9DTP", A);
    expect(heldGuestCode(guestPassTag("pass-a", 2))).toBeNull();
  });

  it("a code without a pass is never held", () => {
    holdGuestCode("K7QM-2XRA-9DTP", null);
    expect(heldGuestCode(A)).toBeNull();
    holdGuestCode("K7QM-2XRA-9DTP", "");
    expect(heldGuestCode("")).toBeNull();
  });

  it("a page restored from the back/forward cache drops it; an ordinary page show does not", () => {
    holdGuestCode("K7QM-2XRA-9DTP", A);
    expect(dropOnRestore({ persisted: false })).toBe(false);
    expect(heldGuestCode(A)).toBe("K7QM-2XRA-9DTP");
    expect(dropOnRestore({ persisted: true })).toBe(true);
    expect(heldGuestCode(A)).toBeNull();
  });

  it("dropGuestCode clears it", () => {
    holdGuestCode("K7QM-2XRA-9DTP", A);
    dropGuestCode();
    expect(heldGuestCode(A)).toBeNull();
  });
});

describe("a second tab of the phone drops the code at once, and is told no code", () => {
  const heard: unknown[] = [];
  let otherTab: BroadcastChannel;
  beforeEach(() => {
    dropGuestCode();
    heard.length = 0;
    otherTab = new BroadcastChannel("ng-guest-code");
    otherTab.onmessage = (e) => heard.push(e.data);
  });
  afterEach(() => otherTab.close());

  it("taking or clearing a code sends the other tabs one word, and the tab that took it keeps its own", async () => {
    holdGuestCode("K7QM-2XRA-9DTP", A);
    await vi.waitFor(() => expect(heard).toEqual(["gone"]));
    expect(heldGuestCode(A), "a tab never hears itself").toBe("K7QM-2XRA-9DTP");
    dropGuestCode();
    await vi.waitFor(() => expect(heard).toEqual(["gone", "gone"]));
    expect(JSON.stringify(heard)).not.toMatch(/K7QM|pass-a/);
  });

  it("another tab's word drops the code and tells the card once; any other message does nothing", async () => {
    holdGuestCode("K7QM-2XRA-9DTP", A);
    let told = 0;
    const stop = onGuestCodeGone(() => told++);
    otherTab.postMessage("hello");
    otherTab.postMessage("gone"); // read in order: "hello" has been read by the time this is
    await vi.waitFor(() => expect(heldGuestCode(A)).toBeNull());
    expect(told).toBe(1);
    stop();
    holdGuestCode("K7QM-2XRA-9DTP", A);
    otherTab.postMessage("gone");
    await vi.waitFor(() => expect(heldGuestCode(A)).toBeNull());
    expect(told, "a listener that stopped hears nothing").toBe(1);
  });
});

describe("where there is no working BroadcastChannel", () => {
  it.each([
    ["is missing", undefined],
    [
      "refuses to open",
      class {
        constructor() {
          throw new Error("refused");
        }
      },
    ],
  ])("holding and dropping still work when it %s", async (_how, stub) => {
    vi.resetModules();
    vi.stubGlobal("BroadcastChannel", stub);
    try {
      const alone = await import("@/lib/guest-code-memory");
      const stop = alone.onGuestCodeGone(() => undefined);
      alone.holdGuestCode("K7QM-2XRA-9DTP", A);
      expect(alone.heldGuestCode(A)).toBe("K7QM-2XRA-9DTP");
      alone.dropGuestCode();
      expect(alone.heldGuestCode(A)).toBeNull();
      stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("every place that holds, shows or leaves asks about the pass", () => {
  const form = readSource("src/components/GuestEntryForm.tsx");
  const card = readSource("src/components/GuestWaitingCard.tsx");
  const view = readSource("src/components/GuestWaitingCardView.tsx");
  const action = readSource("src/app/actions/guest-entry.ts");
  const controls = readSource("src/components/GuestLinkControls.tsx");
  const forget = controls.slice(controls.indexOf("export function GuestForget("), controls.indexOf("export function PlayerViewSwitchLine("));
  const signOut = readSource("src/components/PlayerSignOut.tsx");

  it("the sources were found (control)", () => {
    expect(forget).toContain("forgetThisPhone(");
    expect(signOut).toContain("signOutAction(");
    expect(view).toContain("heldGuestCode(");
  });

  it("Ask to play answers with the pass on both paths that carry a code, and the form holds the code for it", () => {
    expect(action.match(/pass:\s*guestPassTag\(/g) ?? []).toHaveLength(2);
    expect(form).toMatch(/holdGuestCode\(\s*r\.code\s*,\s*r\.pass/);
  });

  it("the card is told the viewer's own pass by the server, and asks for the code with it", () => {
    expect(card).toContain("requirePlayerViewer()");
    expect(card).toMatch(/const pass = guest \? guestPassTag\(guest\.passId, guest\.version\) : null;/);
    expect(card).toMatch(/pass=\{pass\}/);
    expect(card).not.toMatch(/^\s*["']use client["']/m);
    expect(view).toMatch(/heldGuestCode\(\s*pass\s*\)/);
  });

  it("the card drops the code when its page is restored from the back/forward cache", () => {
    expect(view).toContain('addEventListener("pageshow", restored)');
    expect(view).toContain("if (dropOnRestore(e)) setCode(null)");
    expect(view).toContain('removeEventListener("pageshow", restored)');
  });

  it("Forget me on this phone drops the code before it leaves", () => {
    const drop = forget.indexOf("dropGuestCode()");
    expect(drop, "GuestForget's press must call dropGuestCode()").toBeGreaterThan(-1);
    expect(drop).toBeLessThan(forget.indexOf("forgetThisPhone("));
  });

  it("the player app's Sign out drops the code before it leaves", () => {
    const drop = signOut.indexOf("dropGuestCode()");
    expect(drop, "PlayerSignOut's press must call dropGuestCode()").toBeGreaterThan(-1);
    expect(drop).toBeLessThan(signOut.indexOf("signOutAction("));
  });
});
