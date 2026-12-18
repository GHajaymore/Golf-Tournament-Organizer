import { describe, expect, it } from "vitest";
import { describeOrgRoleChange, describeStaffRemoval } from "@/lib/access-roles";
import { onlyOrganizerWords, seatsEndWords, seatsEndedWords } from "../staff-leaving";

/**
 * WHAT ENDS WHEN SOMEBODY COMES OFF THE CLUB'S STAFF, SAID BEFORE AND AFTER THE PRESS.
 *
 * The sentences are the Golf Product Lead's, word for word, so they are typed out here rather than built from the code's own.
 */
const label = (role: string) => ({ owner: "Commissioner", admin: "Admin", member: "Member" })[role] ?? role;
const sam = { name: "Sam Oake", role: "admin" };
const four = { running: 4, alone: ["zz Medal", "zz Cup"] };

describe("what ends when somebody comes off the club's staff", () => {
  it("names the person, the club, how many events stop and the ones handed over", () => {
    const ask = describeStaffRemoval(sam, 2, label, "Hollow Pines", { seats: four, self: false });
    expect(ask.question).toBe("Remove Sam Oake from Hollow Pines?");
    expect(ask.ends).toBe(
      "Sam stops running 4 events. 2 of them have no other organizer, so you become their organizer: zz Medal, zz Cup. Sam stays a player where entered.",
    );
    expect([ask.yes, ask.no]).toEqual(["Remove them", "Keep"]);
  });

  it("asks the same of somebody made a Member, and nothing of a step that keeps them on the staff", () => {
    const made = describeOrgRoleChange(sam, "member", 2, label, "club", { seats: four, self: false });
    expect(made?.question).toBe("Make Sam Oake a member?");
    expect(made?.ends).toBe(seatsEndWords("Sam Oake", four));
    expect(describeOrgRoleChange({ name: "Sam Oake", role: "owner" }, "admin", 2, label, "club", { seats: four, self: false })?.ends).toBeUndefined();
  });

  it("counts one event as one, and says nothing of events when there are none", () => {
    expect(seatsEndWords("Sam Oake", { running: 1, alone: [] })).toBe("Sam stops running 1 event. Sam stays a player where entered.");
    expect(seatsEndWords("Sam Oake", { running: 1, alone: ["zz Cup"] })).toBe(
      "Sam stops running 1 event. It has no other organizer, so you become its organizer: zz Cup. Sam stays a player where entered.",
    );
    expect(seatsEndWords("Sam Oake", { running: 0, alone: [] })).toBe("Sam stays a player where entered.");
  });

  it("says after the press what the presser now organizes", () => {
    expect(seatsEndedWords("Sam Oake removed.", ["zz Medal", "zz Cup"])).toBe("Sam Oake removed. You now organize zz Medal and zz Cup.");
    expect(seatsEndedWords("Sam Oake removed.", [])).toBe("Sam Oake removed.");
  });

  it("sends somebody who is the only organizer to where they choose who takes the events", () => {
    expect(onlyOrganizerWords(["zz Medal", "zz Cup"])).toBe("You are the only organizer of zz Medal and zz Cup.");
    const own = describeStaffRemoval(sam, 2, label, "Hollow Pines", { seats: four, self: true });
    expect(own.ends).toMatch(/^You are the only organizer of zz Medal and zz Cup\. /);
    expect(own.ends).not.toContain("you become");
  });
});
