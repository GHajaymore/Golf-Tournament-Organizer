import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A GUEST'S CODE IS HELD FOR ITS OWN PASS (Security Lead review, 9 Dec 2026), against real rows.
 *
 * The shared phone: guest A asks to play, and the page holds A's code. A presses Forget me on this phone, a soft
 * navigation, so page memory survives. Guest B, also waiting, types their OWN code at `/register` on the same phone:
 * the one door sets B's cookie and soft-navigates to Today, where the waiting card used to show A's code, which opens
 * A's entry once it is confirmed. Here, every step is the real action and the real cookie; only the page memory is the
 * module itself, as the browser would hold it:
 *
 *   - the answer to Ask to play names the pass the code is for, and it is the pass the cookie it set holds (a retry too)
 *   - after Forget and B's typed code, the viewer's pass is B's, and the code held for A is not given to it
 *   - and it is dropped there, so it cannot come back for anybody
 *
 * Break-it (seen red): make `heldGuestCode` ignore the pass it is asked for (return `held.code` whatever it is).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-guest-code-is-held-for-its-own-pass.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
const head = vi.hoisted(() => new Map<string, string>());

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => ({ get: (name: string) => head.get(name.toLowerCase()) ?? null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { guestEntryFor, registerAsGuest } from "@/app/actions/guest-entry";
import { getGuestSession } from "@/lib/guest-auth";
import { guestPassTag } from "@/lib/domain/player-link";
import { dropGuestCode, heldGuestCode, holdGuestCode } from "@/lib/guest-code-memory";
import { arrive, deviceValue, dropClub, makeClub, newNonce, randomAddress, type Club } from "./guest-entry-fixture";

const prisma = new PrismaClient();
const MARK = "zz-guest-code-own-pass";
let club: Club;

const form = (name: string) => ({ name, handicap: "", invitedBy: "" });
const typed = (code: string) => {
  const f = new FormData();
  f.set("code", code);
  return f;
};
/** The pass the waiting card is told is looking: the cookie's live pass, the one the viewer `GuestWaitingCard` asks is made from. */
async function viewerPass(): Promise<string | null> {
  const g = await getGuestSession();
  return g ? guestPassTag(g.passId, g.version) : null;
}

describe("a guest's code is held for its own pass", () => {
  beforeAll(async () => {
    await dropClub(prisma, MARK);
    club = await makeClub(prisma, MARK);
  });
  afterAll(async () => {
    dropGuestCode();
    try {
      await dropClub(prisma, MARK);
    } finally {
      await prisma.$disconnect();
    }
  });

  it("the answer names the pass its cookie holds, and a retry names the same one", async () => {
    const address = randomAddress();
    const device = deviceValue();
    const nonce = newNonce();
    arrive(jar, head, { address, device });
    const first = await registerAsGuest(club.token, form("Wren Halloway"), nonce);
    expect(first.ok && first.code).toBeTruthy();
    const pass = first.ok ? first.pass : undefined;
    expect(pass, "the answer names its pass").toBeTruthy();
    expect(pass).toBe(await viewerPass());
    // The answer was lost and the same press is tried again: the same pass, named again.
    arrive(jar, head, { address, device });
    const again = await registerAsGuest(club.token, form("Wren Halloway"), nonce);
    expect(again).toMatchObject({ ok: true, already: true, pass });
    expect(await viewerPass()).toBe(pass);
  });

  it("on a shared phone, after Forget, the next guest's own typed code never shows them the first guest's", async () => {
    // B entered earlier, on a phone whose battery has since died: B has a waiting entry and their own code.
    arrive(jar, head, { address: randomAddress() });
    const b = await registerAsGuest(club.token, form("Tamsin Okonedo"), newNonce());
    expect(b.ok && b.code && b.pass).toBeTruthy();
    if (!b.ok || !b.code || !b.pass) return;

    // The borrowed phone: A asks to play, and the page holds A's code for A's pass, as `GuestEntryForm` does.
    const phone = deviceValue();
    const address = randomAddress();
    arrive(jar, head, { address, device: phone });
    const a = await registerAsGuest(club.token, form("Ellery Marchbank"), newNonce());
    expect(a.ok && a.code && a.pass).toBeTruthy();
    if (!a.ok || !a.code || !a.pass) return;
    holdGuestCode(a.code, a.pass ?? null);
    expect(heldGuestCode(await viewerPass()), "A's own waiting card shows A's code").toBe(a.code);

    // A presses Forget me on this phone: the cookie goes; page memory, on a soft navigation, would not.
    jar.delete("ng_guest");
    expect(await viewerPass()).toBeNull();

    // B, on the same phone, types their own code at /register: the one door opens B's pass and redirects to Today.
    let digest = "";
    try {
      await guestEntryFor(null, typed(b.code));
    } catch (e) {
      digest = String((e as { digest?: string }).digest ?? "");
    }
    expect(digest).toContain("NEXT_REDIRECT");
    const looking = await viewerPass();
    expect(looking, "the phone now holds B's pass").toBe(b.pass);
    expect(looking).not.toBe(a.pass);

    // B's waiting card asks for B's pass: A's code is not given, and it is gone for good.
    expect(heldGuestCode(looking)).toBeNull();
    expect(heldGuestCode(a.pass), "a code shown to the wrong pass is dropped, not kept").toBeNull();
  });
});
