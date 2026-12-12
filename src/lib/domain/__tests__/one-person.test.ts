import { describe, expect, it } from "vitest";
import { onePerson } from "../one-person";

const entry = (id: string, name: string, status: string, email = "bea@example.invalid") => ({ id, name, email, status });

describe("one person to the money", () => {
  it("reads the entry somebody left as the one they hold now, whichever comes first", () => {
    for (const order of [[0, 1], [1, 0]]) {
      const rows = [entry("old", "Bea", "withdrawn"), entry("new", "bea ", "confirmed")];
      const one = onePerson(order.map((i) => rows[i]));
      expect([one("old"), one("new"), one("nobody")]).toEqual(["new", "new", "nobody"]);
    }
    const waiting = onePerson([entry("old", "Bea", "withdrawn"), entry("wait", "Bea", "waitlisted")]);
    expect(waiting("old")).toBe("wait");
  });

  it("is one entry when every one of them has been left", () => {
    const one = onePerson([entry("b", "Bea", "withdrawn"), entry("a", "Bea", "disqualified")]);
    expect([one("a"), one("b")]).toEqual(["a", "a"]);
  });

  it("keeps a couple on one address apart, two live entries apart, and entries with no address apart", () => {
    const couple = onePerson([entry("bob", "Bob", "withdrawn"), entry("bea", "Bea", "confirmed")]);
    expect(couple("bob")).toBe("bob");
    const live = onePerson([entry("x", "Bea", "confirmed"), entry("y", "Bea", "confirmed")]);
    expect([live("x"), live("y")]).toEqual(["x", "y"]);
    const none = onePerson([entry("x", "Bea", "withdrawn", ""), entry("y", "Bea", "confirmed", "")]);
    expect(none("x")).toBe("x");
  });
});
