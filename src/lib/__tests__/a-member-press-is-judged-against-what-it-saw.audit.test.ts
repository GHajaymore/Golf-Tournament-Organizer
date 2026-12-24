import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { saw } from "./a-press-says-what-it-saw";
import { MEMBER_NAME, memberClub, memberEmail, memberHeld, putBack, scrubMemberClub } from "./member-fixture-untouched-box";

/**
 * EDIT MEMBER, AT ITS DOOR (`updateMember`): WHAT DECIDES A HANDICAP, A TEE OR WHO SIGNS IN IS NEVER PUT OVER A FIGURE NOBODY SAW
 * (D19-UNTOUCHED-BOX). Hard cases written before the build, by the Test Engineer, not the builder. Real rows. Piece C of the
 * Principal Engineer's design (sections 5 and 6, "Edit member").
 *
 * What is ruled, and where:
 *   - the index (figure, kind and source, one fact): rule 2, in `setPlayerIndex`'s own sentence ("… meanwhile. Look again …");
 *   - N6 (Fable's second read, 22 Dec, section 4): a refused press is never a force. Refused naming 10.1, a third screen stores 11.0,
 *     pressed again having been shown 10.1: refused again, naming 11.0. Again, having seen 11.0: saved;
 *   - N7 (the same read): a note AND a figure typed over an unseen one: refused WHOLE, the note not half-saved;
 *   - the email and the handicap id (with its body, one fact) are RULE 2, not rule 3 (Fable's read, "one fact moved"; the ruling's
 *     correction of 23 Dec): the email ties the member to a sign-in and to their index on entry (`access.ts`, `enter.ts`); the id
 *     decides who owns the index. Not sent, each is left as held (rule 1); typed over a newer one, refused in words naming it;
 *   - MG-1 (the ruling, "Unruled fields", 23 Dec): gender is rule 2, one fact: it picks the ladies' tees, so the rating, the slope
 *     and the strokes.
 *
 * Every press carries the member's name as it is held, as the form does: on main a press without the name throws, and that red
 * would be the door's shape, not the fault. RED on main, every row: main reads no `saw`, and writes every field of the form
 * whether sent or not (an email or a handicap id not sent is written back blank). The CONTROLS (the person saw what the club
 * holds; preferred tee, rule 3; the same figure twice, rule 4) are `a-member-press-is-judged-against-what-it-saw-controls.audit.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts a-member-press-is-judged-against-what-it-saw
 */

const prisma = new PrismaClient();
const MARK = "zz-member-saw-audit";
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
/** A press of these fields, by a secretary whose form showed those. The name goes with it as held (see the head of this file). */
const press = (fields: Record<string, unknown>, seen: Record<string, unknown>) => updateMember(memberId, saw({ name: NAME, ...fields } as Press, seen));
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `figure` is a pattern: an index is said to one place ("11.0"), whole or not. */
const indexMeanwhile = (figure: string) => new RegExp(`^${escaped(NAME)}'s index was changed to ${figure} meanwhile\\. Look again before saving\\.$`);
const lookAgain = /on another screen\. Look again before saving\.$/;

describe("the index: a refusal is never a force (N6), and a refused press is refused whole (N7)", () => {
  it("N6 9.8 over an unseen 10.1 refused; a third screen stores 11.0; 9.8 again, having been shown 10.1, refused naming 11.0; again having seen 11.0, saved", async () => {
    await anotherOrganizer({ handicap: 10.1 });
    const first = await press({ handicap: 9.8 }, { handicap: 12.4 });
    expect((await held()).handicap, "9.8, typed over the 12.4 the secretary saw, was stored over the 10.1 they never saw, without a word").toBe(10.1);
    expect(first.ok).toBe(false);
    expect(first.error ?? "", "the refusal is not said in setPlayerIndex's words, naming 10.1").toMatch(indexMeanwhile("10\\.1"));

    await anotherOrganizer({ handicap: 11 });
    const second = await press({ handicap: 9.8 }, { handicap: 10.1 });
    expect((await held()).handicap, "the press after a refusal went through as a force, over an 11.0 nobody showed the secretary").toBe(11);
    expect(second.ok, "the press after a refusal was answered as if it had saved").toBe(false);
    expect(second.error ?? "", "the second refusal does not name the 11.0 now held").toMatch(indexMeanwhile("11(\\.0)?"));

    const third = await press({ handicap: 9.8 }, { handicap: 11 });
    expect(third.ok, `typed over the 11.0 the refusal named, it was refused: ${third.error ?? ""}`).toBe(true);
    expect((await held()).handicap).toBe(9.8);
  });

  it("N7 a note and 9.8 typed together over an unseen 10.1: refused, and NOTHING is stored, the note included", async () => {
    await anotherOrganizer({ handicap: 10.1 });
    const said = await press({ handicap: 9.8, notes: NOTE }, { handicap: 12.4 });
    const after = await held();
    expect({ handicap: after.handicap, notes: after.notes }, "a refused press saved part of itself, or the 9.8 went over the 10.1").toEqual({ handicap: 10.1, notes: "" });
    expect(said.ok).toBe(false);
    expect(said.error ?? "").toMatch(indexMeanwhile("10\\.1"));
  });
});

describe("the email: it ties the member to a sign-in, so it is rule 2", () => {
  it("ME-R1 another organizer corrected the email; a press of a note alone keeps their address", async () => {
    await anotherOrganizer({ email: memberEmail(MARK, "corrected") });
    const said = await press({ notes: NOTE }, {});
    expect(said.ok, `a note alone was refused: ${said.error ?? ""}`).toBe(true);
    const after = await held();
    expect(after.email, "a press that did not send the email wrote over the address another organizer corrected").toBe(memberEmail(MARK, "corrected"));
    expect(after.notes).toBe(NOTE);
  });

  it("ME-R2 an address typed over the one the form showed, while the club holds another organizer's correction: refused naming it, nothing stored", async () => {
    await anotherOrganizer({ email: memberEmail(MARK, "corrected") });
    const said = await press({ email: memberEmail(MARK, "typed"), notes: NOTE }, { email: memberEmail(MARK, "drawn") });
    const after = await held();
    expect({ email: after.email, notes: after.notes }, "an address typed over one the secretary never saw was stored, or part of the press was").toEqual({
      email: memberEmail(MARK, "corrected"),
      notes: "",
    });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal is not the design's sentence, naming the address now held").toBe(
      `${NAME}'s email was changed to ${memberEmail(MARK, "corrected")} on another screen. Look again before saving.`,
    );
  });
});

describe("the handicap id: it decides who owns the index, so it is rule 2", () => {
  it("MH-R1 another organizer gave the member a handicap id; a press of a note alone keeps it", async () => {
    await anotherOrganizer({ ghin: "40117" });
    const said = await press({ notes: NOTE }, {});
    expect(said.ok, `a note alone was refused: ${said.error ?? ""}`).toBe(true);
    const after = await held();
    expect(after.ghin, "a press that did not send the id wrote it back blank: hand-editing of an association figure reopened").toBe("40117");
    expect(after.notes).toBe(NOTE);
  });

  it("MH-R2 an id typed over the blank the form showed, while the club holds another organizer's: refused naming it, nothing stored", async () => {
    await anotherOrganizer({ ghin: "40117" });
    const said = await press({ ghin: "40266", notes: NOTE }, { ghin: "" });
    const after = await held();
    expect({ ghin: after.ghin, notes: after.notes }, "an id typed over one the secretary never saw was stored, or part of the press was").toEqual({ ghin: "40117", notes: "" });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal does not name the id now held").toMatch(/\b40117\b/);
    expect(said.error ?? "").toMatch(lookAgain);
  });
});

describe("gender: it picks the ladies' tees, so it is rule 2 (MG-1)", () => {
  it("MG-1 a gender sent having seen none, while the club holds another organizer's: refused naming it, nothing stored", async () => {
    await anotherOrganizer({ gender: "female" });
    const said = await press({ gender: "male", notes: NOTE }, { gender: "" });
    const after = await held();
    expect({ gender: after.gender, notes: after.notes }, "a gender sent over one the secretary never saw was stored, or part of the press was").toEqual({ gender: "female", notes: "" });
    expect(said.ok).toBe(false);
    expect(said.error ?? "", "the refusal is not the ruling's sentence").toMatch(
      new RegExp(`^${escaped(NAME)}'s gender was changed to (Female|Woman) on another screen\\. Look again before saving\\.$`),
    );
  });
});
