import { describe, it, expect } from "vitest";
import { asEntry } from "../my-season";
import { nextDeliveryStatus } from "../email-delivery";

// H41: a lookup object also answers to the words every Object carries ("constructor", "__proto__").
describe("a word an Object carries is not a real entry", () => {
  it("asEntry: a status of 'constructor' or '__proto__' is no season entry; real ones still are", () => {
    expect(asEntry("constructor")).toBeNull();
    expect(asEntry("__proto__")).toBeNull();
    expect(asEntry("confirmed")).toBe("confirmed");
  });

  it("nextDeliveryStatus: an event type of 'constructor' moves nothing; a status of 'constructor' ranks as none", () => {
    expect(nextDeliveryStatus("sent", "constructor")).toBeNull();
    expect(nextDeliveryStatus("sent", "__proto__")).toBeNull();
    // A current status that is a prototype word is unknown (rank of ""), so a real event still moves it.
    expect(nextDeliveryStatus("constructor", "email.delivered")).toBe("delivered");
    expect(nextDeliveryStatus("__proto__", "email.delivered")).toBe("delivered");
  });
});
