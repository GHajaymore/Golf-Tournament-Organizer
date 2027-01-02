import { describe, it, expect } from "vitest";
import { mayWriteTo, cannotWriteWords, visibleScopes, canPostToScope, scopeKey, type MembershipContext } from "@/lib/domain/messaging";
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
 *   | player, entry waiting       | no        | no      | no         | no        | no           |
 *   | player, left the field      | no        | no      | no         | no        | no           |
 *   | member of the club, no entry| no        | no      | no         | no        | no           |
 */

const STATES = ["confirmed", "pending", "waitlisted", "withdrawn", "disqualified"] as const;
const FIELD = STATES.map((status) => ({ id: `zz-${status}`, status }));

type Writer = Pick<MembershipContext, "role" | "playerId" | "leftPlayerId">;
const WRITERS: [string, Writer, string][] = [
  ["organizer", { role: "admin", playerId: null }, "YYYYY"],
  ["organizer who also plays", { role: "admin", playerId: "zz-own" }, "YYYYY"],
  ["organizer whose own entry has left the field", { role: "admin", playerId: null, leftPlayerId: "zz-own" }, "YYYYY"],
  ["assistant", { role: "assistant", playerId: null }, "YYYYY"],
  ["player, confirmed entry", { role: "player", playerId: "zz-own" }, "Y...."],
  ["player, left the field", { role: "player", playerId: null, leftPlayerId: "zz-own" }, "....."],
  // An entry that waits is not in the context at all: the same row as no entry.
  ["player whose entry waits, or a member of the club with no entry", { role: "player", playerId: null }, "....."],
];

const ONCE_CONFIRMED = "You can write to other players once you have a confirmed entry in this event.";
const LEFT = "You're not playing in this event now, so you can read this but not post. Ask the organizer if that is wrong.";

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
  it("says when, in one sentence true for an entry that waits and for no entry, and does not name the organizer", () => {
    expect(cannotWriteWords({ role: "player", playerId: null })).toBe(ONCE_CONFIRMED);
    expect(ONCE_CONFIRMED).not.toMatch(/organi[sz]er/i);
    expect(ONCE_CONFIRMED).not.toContain("your entry");
  });

  it("somebody who has left the field is given the sentence they are given everywhere else", () => {
    expect(cannotWriteWords({ role: "player", playerId: null, leftPlayerId: "zz-own" })).toBe(LEFT);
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

  it("belongs to an entry in the field or one that has left it; somebody with neither has none", () => {
    expect(visibleScopes(ctx({ playerId: "zz-in" }))).toContain(scopeKey("desk", "zz-in"));
    const left = ctx({ leftPlayerId: "zz-left" });
    expect(visibleScopes(left)).toContain(scopeKey("desk", "zz-left"));
    expect(canPostToScope(left, scopeKey("desk", "zz-left"))).toBe(true);
    // An entry that waits, and no entry: nothing of the event's, and no line, their own entry's included.
    expect(visibleScopes(ctx({}))).toEqual([]);
    expect(canPostToScope(ctx({}), scopeKey("desk", "zz-cal"))).toBe(false);
  });
});

describe("each Messages page says the words, once, to everybody the rule gives nobody", () => {
  const PAGES: [string, string[]][] = [
    ["the player's app", ["src", "app", "(player)", "me", "messages", "page.tsx"]],
    ["the console", ["src", "app", "(app)", "messages", "page.tsx"]],
  ];
  it.each(PAGES)("%s", (_name, path) => {
    const page = readSource(...path);
    expect(page.split("cannotWriteWords(ctx) ||").length - 1, "the sub-heading does not ask the words").toBe(1);
    expect(page, "somebody who has left the field is kept the old sub-heading").not.toMatch(/leftPlayerId\s*&&\s*cannotWriteWords/);
  });

  it("New message is drawn only with somewhere to post or somebody to pick, and the empty list does not say to start one", () => {
    const client = readSource("src", "components", "MessagesClient.tsx");
    expect(client).toContain("const canStart = composable.length > 0 || people.length > 0;");
    expect(client).toMatch(/\{canStart && \(\s*<button[\s\S]{0,400}?<Icon name="plus" \/> New message/);
    expect(client).toContain('No conversations yet{canStart ?');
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
