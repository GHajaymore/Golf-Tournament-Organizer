import { describe, it, expect } from "vitest";
import { mayWriteTo, cannotWriteWords, deskOf, visibleScopes, canPostToScope, scopeKey, type MembershipContext } from "@/lib/domain/messaging";
import { readSource } from "@/lib/__tests__/source";

/**
 * A PLAYER WRITES TO THE OTHERS PLAYING (Golf Product Lead, 1 Jan 2027).
 *
 * `mayWriteTo` is the one rule for who a person may START a conversation with. It is worked here by another route than
 * the code takes: the ruling's own table, every writer against every state an entry can be in, written out cell by cell.
 *
 *   | Who writes                  | confirmed | pending | waitlisted | withdrawn | disqualified |
 *   | organizer                   | yes       | yes     | yes        | yes       | yes          |
 *   | assistant                   | yes       | yes     | yes        | yes       | yes          |
 *   | player, confirmed entry     | yes       | no      | no         | no        | no           |
 *   | player, waiting             | no        | no      | no         | no        | no           |
 *   | player, left the field      | no        | no      | no         | no        | no           |
 *   | member of the club, no entry| no        | no      | no         | no        | no           |
 */

const STATES = ["confirmed", "pending", "waitlisted", "withdrawn", "disqualified"] as const;
const FIELD = STATES.map((status) => ({ id: `zz-${status}`, status }));

type Writer = Pick<MembershipContext, "role" | "playerId" | "leftPlayerId" | "waitingPlayerId">;
const WRITERS: [string, Writer, string][] = [
  ["organizer", { role: "admin", playerId: null }, "YYYYY"],
  ["organizer who also plays", { role: "admin", playerId: "zz-own" }, "YYYYY"],
  ["organizer whose own entry waits", { role: "admin", playerId: null, waitingPlayerId: "zz-own" }, "YYYYY"],
  ["assistant", { role: "assistant", playerId: null }, "YYYYY"],
  ["player, confirmed entry", { role: "player", playerId: "zz-own" }, "Y...."],
  ["player, waiting", { role: "player", playerId: null, waitingPlayerId: "zz-own" }, "....."],
  ["player, left the field", { role: "player", playerId: null, leftPlayerId: "zz-own" }, "....."],
  ["member of the club, no entry", { role: "player", playerId: null }, "....."],
];

const ONCE_CONFIRMED = "You can write to other players once your entry is confirmed.";

describe("who a person may start a conversation with", () => {
  it.each(WRITERS)("%s", (_name, writer, row) => {
    const allowed = new Set(mayWriteTo(writer, FIELD).map((e) => e.status));
    expect(STATES.map((s) => (allowed.has(s) ? "Y" : ".")).join("")).toBe(row);
  });

  it("keeps the entries as they were given: the same rows, in the same order, and never one it was not handed", () => {
    const three = [FIELD[0], FIELD[1], { id: "zz-second", status: "confirmed" }];
    expect(mayWriteTo({ role: "player", playerId: "zz-own" }, three)).toEqual([three[0], three[2]]);
    expect(mayWriteTo({ role: "admin", playerId: null }, three)).toEqual(three);
    expect(mayWriteTo({ role: "admin", playerId: null }, [])).toEqual([]);
  });

  it("a status it does not know is not a confirmed entry", () => {
    expect(mayWriteTo({ role: "player", playerId: "zz-own" }, [{ status: "" }, { status: "Confirmed" }, { status: "invited" }])).toEqual([]);
  });
});

describe("the words for somebody who is offered nobody", () => {
  it("says when, and names the organizer only to somebody who has that line", () => {
    expect(cannotWriteWords({ role: "player", playerId: null, waitingPlayerId: "zz-own" })).toBe(`${ONCE_CONFIRMED} You can message the organizer now.`);
    expect(cannotWriteWords({ role: "player", playerId: null })).toBe(ONCE_CONFIRMED);
  });

  it("somebody who has left the field is given the sentence they are given everywhere else", () => {
    expect(cannotWriteWords({ role: "player", playerId: null, leftPlayerId: "zz-own" })).toBe(
      "You're not playing in this event now, so you can read this but not post. Ask the organizer if that is wrong.",
    );
  });

  it("an entry that waits speaks before one that left: it is the one that can still be confirmed", () => {
    expect(cannotWriteWords({ role: "player", playerId: null, leftPlayerId: "zz-old", waitingPlayerId: "zz-new" })).toContain(ONCE_CONFIRMED);
  });

  it.each(WRITERS)("%s: there are words exactly when the whole field is refused", (_name, writer, row) => {
    expect(cannotWriteWords(writer) !== "").toBe(row === ".....");
  });
});

describe("the line to the organizer", () => {
  const ctx = (over: Partial<MembershipContext>): MembershipContext => ({
    whoKey: "zz-cal@example.invalid",
    guest: false,
    muted: false,
    role: "player",
    organizationId: "zz-org",
    eventId: "zz-event",
    playerId: null,
    onRoster: false,
    groupIds: [],
    stageIds: [],
    teamIds: [],
    matchIds: [],
    foursomeIds: [],
    directThreadIds: [],
    staffScopes: { groupIds: [], stageIds: [], teamIds: [], playerIds: [] },
    ...over,
  });

  it("is the entry's own: in the field first, then left it, then waiting; nobody's for somebody with no entry", () => {
    expect(deskOf({ playerId: "zz-in", leftPlayerId: null, waitingPlayerId: null })).toBe("zz-in");
    expect(deskOf({ playerId: null, leftPlayerId: "zz-left", waitingPlayerId: "zz-waiting" })).toBe("zz-left");
    expect(deskOf({ playerId: null, waitingPlayerId: "zz-waiting" })).toBe("zz-waiting");
    expect(deskOf({ playerId: null })).toBeNull();
  });

  it("somebody waiting has that line and nothing else of the event's", () => {
    const waiting = ctx({ waitingPlayerId: "zz-cal" });
    expect(visibleScopes(waiting)).toEqual([scopeKey("desk", "zz-cal")]);
    expect(canPostToScope(waiting, scopeKey("desk", "zz-cal"))).toBe(true);
    // CONTROL: without the entry there is no line, and another entry's line is never theirs.
    expect(visibleScopes(ctx({}))).toEqual([]);
    expect(canPostToScope(waiting, scopeKey("desk", "zz-ann"))).toBe(false);
  });
});

describe("the list and the press ask the one rule", () => {
  const service = readSource("src", "lib", "services", "messaging.ts");
  const piece = (from: string, to: string) => service.slice(service.indexOf(from), service.indexOf(to, service.indexOf(from) + from.length));

  it("the press counts the entries the rule leaves, and refuses a request that names any other", () => {
    const press = piece("export async function openDirectThreadWithPlayers(", "\nasync function openDirectThread(");
    expect(press).toContain("if (mayWriteTo(ctx, players).length !== wanted.length) {");
    expect(press).toContain("cannotWriteWords(ctx)");
  });

  it("the list is made from the entries the rule leaves", () => {
    const list = piece("export async function messageableField(", "export async function unreadTotal(");
    expect(list).toContain("mayWriteTo(ctx, field)");
    expect(list.match(/\bfield\b\.(map|filter|flatMap)/g), "the list reads the field without asking the rule").toBeNull();
  });

  it("both read each entry's state for it", () => {
    expect(piece("export async function openDirectThreadWithPlayers(", "\nasync function openDirectThread(")).toContain("standing: true, status: true }");
    expect(piece("export async function messageableField(", "export async function unreadTotal(")).toContain("standing: true, status: true }");
  });
});
