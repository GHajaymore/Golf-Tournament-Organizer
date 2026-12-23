import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";
import { MEMBER_NAME, memberClub, memberEmail, memberHeld, putBack, scrubMemberClub } from "./member-fixture-untouched-box";

/**
 * THE CONTROLS of `a-member-press-is-judged-against-what-it-saw.audit.test.ts` (Edit member, `updateMember`; D19-UNTOUCHED-BOX).
 * GREEN on main, and green after the cure: what the club must still store.
 *
 *   - a figure typed over the one the club holds (the person saw it) is stored: the index with a note (N7's twin), the email, the
 *     handicap id, the gender;
 *   - MP-1 (the ruling, "Unruled fields", 23 Dec): the preferred tee is free text no rule reads, so rule 3: typed wins, even over
 *     another organizer's newer text, and nothing is refused;
 *   - rule 4: the same address sent again (a lost answer) is Saved, not refused.
 *
 * Every press carries the member's name as it is held, as the form does. The planted faults
 * (`qa-breaks-untouched-box.json`, UB26 to UB30) each take one of these stores out of `updateMember`.
 *
 *   npx vitest run --config vitest.audit.config.ts a-member-press-is-judged-against-what-it-saw-controls
 */

const prisma = new PrismaClient();
const MARK = "zz-member-saw-ctl-audit";
const session: Record<string, string> = {};
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { updateMember } = await import("@/app/actions/roster");
type Press = Parameters<typeof updateMember>[1];

let memberId = "";
const NAME = MEMBER_NAME(MARK);
const NOTE = "Prefers an early tee time";

beforeAll(async () => {
  const club = await memberClub(prisma, MARK);
  memberId = club.memberId;
  Object.assign(session, club.session);
});

afterAll(async () => {
  try {
    await scrubMemberClub(prisma, MARK);
  } finally {
    await prisma.$disconnect();
  }
});

beforeEach(async () => {
  await putBack(prisma, MARK, memberId);
});

const held = () => memberHeld(prisma, memberId);
const anotherOrganizer = (data: Record<string, unknown>) => prisma.member.update({ where: { id: memberId }, data });
const press = (fields: Record<string, unknown>, seen: Record<string, unknown>) => updateMember(memberId, saw({ name: NAME, ...fields } as Press, seen));

describe("CONTROL: a figure typed over the one the club holds is stored", () => {
  it("N7-C a note and 9.8 typed over the 12.4 the club holds: both are stored", async () => {
    const said = await press({ handicap: 9.8, notes: NOTE }, { handicap: 12.4 });
    expect(said.ok, said.error).toBe(true);
    const after = await held();
    expect({ handicap: after.handicap, notes: after.notes }).toEqual({ handicap: 9.8, notes: NOTE });
  });

  it("ME-C1 an address typed over the one the club holds is stored", async () => {
    const said = await press({ email: memberEmail(MARK, "typed") }, { email: memberEmail(MARK, "drawn") });
    expect(said.ok, said.error).toBe(true);
    expect((await held()).email).toBe(memberEmail(MARK, "typed"));
  });

  it("MH-C1 a handicap id typed over the blank the club holds is stored", async () => {
    const said = await press({ ghin: "40266" }, { ghin: "" });
    expect(said.ok, said.error).toBe(true);
    expect((await held()).ghin).toBe("40266");
  });

  it("MG-C1 a gender chosen over the none the club holds is stored", async () => {
    const said = await press({ gender: "female" }, { gender: "" });
    expect(said.ok, said.error).toBe(true);
    expect((await held()).gender).toBe("female");
  });
});

describe("CONTROL: plain text and the same figure twice", () => {
  it("MP-1 a preferred tee typed over another organizer's newer text is stored, and nothing is refused (rule 3)", async () => {
    await anotherOrganizer({ preferredTee: "yellow" });
    const said = await press({ preferredTee: "the blues" }, { preferredTee: "white" });
    expect(said.ok, `a preferred tee, which no rule reads, was refused: ${said.error ?? ""}`).toBe(true);
    expect((await held()).preferredTee).toBe("the blues");
  });

  it("ME-C2 rule 4: an address sent again having seen the old one, while the club already holds it, is Saved", async () => {
    await anotherOrganizer({ email: memberEmail(MARK, "typed") });
    const said = await press({ email: memberEmail(MARK, "typed") }, { email: memberEmail(MARK, "drawn") });
    expect(said.ok, `the same address sent twice was refused: ${said.error ?? ""}`).toBe(true);
    expect((await held()).email).toBe(memberEmail(MARK, "typed"));
  });
});
