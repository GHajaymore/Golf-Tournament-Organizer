import { describe, it, expect } from "vitest";
import {
  ACTING_SIDES,
  PAYMENT_ACTS,
  PAYMENT_NOTE_MAX,
  PAYMENT_STATUSES,
  cleanPaymentChange,
  cleanPaymentRecord,
  isCalendarDay,
  isRefused,
  nextStatus,
  settleCapRefusal,
  settles,
  sideOf,
  writesSettlement,
  type PaymentAct,
  type PaymentParties,
  type PaymentSide,
  type PaymentStatus,
} from "@/lib/domain/payment-record";
import { clubToday } from "@/lib/domain/club-clock";

/**
 * A RECORDED PAYMENT AND WHERE IT STANDS (R1 of the record-only money design, 8 Dec 2026).
 *
 * Ajay's five rules, written out here as the table a treasurer would draw on paper, NOT read back from the code's
 * table: every (status, act, side) is asked of `nextStatus`, and exactly the cells below move a record. Every other
 * combination ((6 statuses + new) x 9 acts x 4 sides = 252, less these 14) is refused with words.
 */

const SIDES: readonly PaymentSide[] = ["payer", "receiver", "staff", "other"];

/** "from|act|side" -> to. Rule numbers are Ajay's, 8 Dec 2026. */
const EXPECTED: Record<string, PaymentStatus> = {
  // 1. The receiver's "Got it" settles at once.
  "new|record|receiver": "settled",
  "waiting|got-it|receiver": "settled",
  // 2. A payer's record waits for the receiver.
  "new|record|payer": "waiting",
  "waiting|edit|payer": "waiting",
  "waiting|withdraw|payer": "withdrawn",
  // 3. An organizer records a payment as settled.
  "new|record|staff": "settled",
  // 4. Not received settles nothing; an organizer resolves it either way; the payer may resubmit.
  "waiting|not-received|receiver": "not-received",
  "not-received|resolve-paid|staff": "settled",
  "not-received|resolve-not-paid|staff": "not-paid",
  "not-received|edit|payer": "waiting",
  // A settled payment is corrected or undone by whoever's word settled it.
  "settled|correct|receiver": "settled",
  "settled|correct|staff": "settled",
  "settled|undo|receiver": "undone",
  "settled|undo|staff": "undone",
};

const ann = "p-ann";
const bob = "p-bob";
const cat = "p-cat";
const annToBob: PaymentParties = { fromKind: "player", fromPlayerId: ann, toKind: "player", toPlayerId: bob };

describe("the table: every status, every act, every side", () => {
  for (const from of ["new", ...PAYMENT_STATUSES] as const) {
    for (const act of PAYMENT_ACTS) {
      for (const side of SIDES) {
        const key = `${from}|${act}|${side}`;
        it(key, () => {
          const got = nextStatus(from, act, side);
          if (key in EXPECTED) {
            expect(got).toBe(EXPECTED[key]);
          } else {
            expect(isRefused(got), `${key} moved a record to ${String(got)}`).toBe(true);
            if (isRefused(got)) expect(got.refused.length).toBeGreaterThan(10);
          }
        });
      }
    }
  }

  it("counts its own cells (a table that lost a row would pass on fewer)", () => {
    let moves = 0;
    for (const from of ["new", ...PAYMENT_STATUSES] as const)
      for (const act of PAYMENT_ACTS) for (const side of SIDES) if (!isRefused(nextStatus(from, act, side))) moves++;
    expect(moves).toBe(Object.keys(EXPECTED).length);
  });

  it("rule 5: the payer can never settle their own payment, by any act, from any status", () => {
    for (const from of ["new", ...PAYMENT_STATUSES] as const)
      for (const act of PAYMENT_ACTS) {
        const got = nextStatus(from, act, "payer");
        if (!isRefused(got) && got === "settled") throw new Error(`${from}|${act} let the payer settle`);
      }
  });

  it("a refusal says why in the person's words", () => {
    expect(nextStatus("waiting", "got-it", "payer")).toEqual({ refused: "Only the person who was paid can say it arrived." });
    expect(nextStatus("not-received", "resolve-paid", "payer")).toEqual({
      refused: "Only an organizer who is not one of the two people can resolve it.",
    });
    expect(nextStatus("undone", "undo", "staff")).toEqual({ refused: "That cannot be done to a payment that is undone." });
    expect(nextStatus("new", "record", "other")).toEqual({
      refused: "Only the two people involved, or an organizer, can record a payment.",
    });
  });

  it("only settled reduces anything, and only player to player writes a Settlement", () => {
    expect(PAYMENT_STATUSES.filter(settles)).toEqual(["settled"]);
    expect(writesSettlement(annToBob)).toBe(true);
    expect(writesSettlement({ fromKind: "player", fromPlayerId: ann, toKind: "club", toPlayerId: "" })).toBe(false);
    expect(writesSettlement({ fromKind: "club", fromPlayerId: "", toKind: "player", toPlayerId: bob })).toBe(false);
  });

  it("the actors are three people and nothing else", () => {
    expect([...ACTING_SIDES]).toEqual(["payer", "receiver", "staff"]);
  });
});

describe("which side a person is", () => {
  it("the two people are their side, whether or not they run the tournament", () => {
    expect(sideOf(annToBob, { playerId: ann, isStaff: false })).toBe("payer");
    expect(sideOf(annToBob, { playerId: bob, isStaff: false })).toBe("receiver");
    // An organizer who owes is the payer: their record waits like anybody's.
    expect(sideOf(annToBob, { playerId: ann, isStaff: true })).toBe("payer");
    expect(sideOf(annToBob, { playerId: bob, isStaff: true })).toBe("receiver");
  });

  it("an organizer who is neither is staff; anybody else is nobody to this payment", () => {
    expect(sideOf(annToBob, { playerId: cat, isStaff: true })).toBe("staff");
    expect(sideOf(annToBob, { playerId: null, isStaff: true })).toBe("staff");
    expect(sideOf(annToBob, { playerId: cat, isStaff: false })).toBe("other");
    expect(sideOf(annToBob, { playerId: null, isStaff: false })).toBe("other");
  });

  it("an empty player id is nobody, never a match for an empty party", () => {
    const toClub: PaymentParties = { fromKind: "player", fromPlayerId: ann, toKind: "club", toPlayerId: "" };
    expect(sideOf(toClub, { playerId: "", isStaff: false })).toBe("other");
    expect(sideOf(toClub, { playerId: null, isStaff: true })).toBe("receiver");
    expect(sideOf({ fromKind: "club", fromPlayerId: "", toKind: "player", toPlayerId: bob }, { playerId: null, isStaff: true })).toBe("payer");
  });
});

describe("the boundary: a payload is whatever the caller likes", () => {
  const today = "2026-12-08";
  const good = { from: { kind: "player", playerId: ann }, to: { kind: "player", playerId: bob }, cents: 2500, method: "bank", paidOn: today };

  it("a good payload is cleaned", () => {
    const r = cleanPaymentRecord({ ...good, note: "  on the\u0007 18th\n " }, { clubToday: today });
    expect(r).toEqual({ ok: true, value: { parties: annToBob, cents: 2500, method: "bank", paidOn: today, note: "on the 18th" } });
  });

  it.each([
    ["status", { status: "settled" }],
    ["currency", { currency: "GBP" }],
    ["recordedAs", { recordedAs: "receiver" }],
    ["recordedByEmail", { recordedByEmail: "x@example.invalid" }],
    ["side", { side: "staff" }],
  ])("refuses a payload carrying %s", (_k, extra) => {
    expect(cleanPaymentRecord({ ...good, ...extra }, { clubToday: today }).ok).toBe(false);
  });

  it("refuses a method not on the list", () => {
    expect(cleanPaymentRecord({ ...good, method: "crypto" }, { clubToday: today })).toEqual({ ok: false, error: "Choose how it was paid." });
  });

  it.each([0, -1, 1.5, Number.NaN, "25", 100_000_001])("refuses the amount %s", (cents) => {
    expect(cleanPaymentRecord({ ...good, cents }, { clubToday: today }).ok).toBe(false);
  });

  it("a note of 140 characters is kept and 141 refused", () => {
    expect(cleanPaymentRecord({ ...good, note: "x".repeat(PAYMENT_NOTE_MAX) }, { clubToday: today }).ok).toBe(true);
    expect(cleanPaymentRecord({ ...good, note: "x".repeat(PAYMENT_NOTE_MAX + 1) }, { clubToday: today })).toEqual({
      ok: false,
      error: "Keep the note to 140 characters.",
    });
  });

  it("refuses the club as a party until R2, and one person paying themselves", () => {
    expect(cleanPaymentRecord({ ...good, to: { kind: "club" } }, { clubToday: today })).toEqual({
      ok: false,
      error: "A payment to or from the club cannot be recorded yet.",
    });
    expect(cleanPaymentRecord({ ...good, to: { kind: "player", playerId: ann } }, { clubToday: today }).ok).toBe(false);
    expect(cleanPaymentRecord({ ...good, to: { kind: "player", playerId: bob, name: "Bob" } }, { clubToday: today }).ok).toBe(false);
  });

  it("the day it was paid is the CLUB's: one day past its today is refused at UTC+14 and at UTC-11", () => {
    // One instant; two clubs a day apart on the calendar (Kiritimati UTC+14, Pago Pago UTC-11).
    const instant = new Date("2026-12-08T05:00:00Z");
    const east = clubToday("Pacific/Kiritimati", instant);
    const west = clubToday("Pacific/Pago_Pago", instant);
    expect(east).toBe("2026-12-08");
    expect(west).toBe("2026-12-07");
    expect(cleanPaymentRecord({ ...good, paidOn: "2026-12-08" }, { clubToday: east }).ok).toBe(true);
    expect(cleanPaymentRecord({ ...good, paidOn: "2026-12-09" }, { clubToday: east })).toEqual({
      ok: false,
      error: "The day it was paid cannot be after today.",
    });
    expect(cleanPaymentRecord({ ...good, paidOn: "2026-12-07" }, { clubToday: west }).ok).toBe(true);
    expect(cleanPaymentRecord({ ...good, paidOn: "2026-12-08" }, { clubToday: west })).toEqual({
      ok: false,
      error: "The day it was paid cannot be after today.",
    });
  });

  it("a day that is not on the calendar is refused", () => {
    for (const bad of ["2026-02-29", "2026-13-01", "2026-04-31", "08/12/2026", "2026-12-8"]) expect(isCalendarDay(bad)).toBe(false);
    expect(isCalendarDay("2028-02-29")).toBe(true);
    expect(cleanPaymentRecord({ ...good, paidOn: "2026-02-30" }, { clubToday: today }).ok).toBe(false);
  });

  it("a change names at least one detail and nothing else", () => {
    expect(cleanPaymentChange({ cents: 2000 }, { clubToday: today })).toEqual({ ok: true, value: { cents: 2000 } });
    expect(cleanPaymentChange({}, { clubToday: today })).toEqual({ ok: false, error: "Nothing was changed." });
    expect(cleanPaymentChange({ status: "settled" }, { clubToday: today }).ok).toBe(false);
    expect(cleanPaymentChange({ withdraw: true }, { clubToday: today }).ok).toBe(false);
    expect(cleanPaymentChange({ paidOn: "2026-12-09" }, { clubToday: today }).ok).toBe(false);
  });
});

describe("never settle more than is owed", () => {
  it("fits inside what both still owe and are owed", () => {
    expect(settleCapRefusal({ addCents: 2500, payerOwesCents: 2500, receiverIsOwedCents: 4000, currency: "USD" })).toBeNull();
    expect(settleCapRefusal({ addCents: 2501, payerOwesCents: 2500, receiverIsOwedCents: 4000, currency: "USD" })).toBe(
      "That is more than is still owed. At most $25.00 can be settled.",
    );
    expect(settleCapRefusal({ addCents: 2000, payerOwesCents: 2500, receiverIsOwedCents: 1500, currency: "USD" })).toMatch(/\$15\.00/);
  });

  it("nothing owed is nothing to settle; lowering never over-settles", () => {
    expect(settleCapRefusal({ addCents: 1, payerOwesCents: 0, receiverIsOwedCents: 5000, currency: "USD" })).toBe(
      "Nothing final is owed between them, so there is nothing to settle.",
    );
    expect(settleCapRefusal({ addCents: -500, payerOwesCents: 0, receiverIsOwedCents: 0, currency: "USD" })).toBeNull();
  });
});

// Type-level: an act list a future edit grows is still asked above, because the loops read the list.
const _acts: readonly PaymentAct[] = PAYMENT_ACTS;
void _acts;
