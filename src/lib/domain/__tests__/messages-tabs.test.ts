import { describe, it, expect, vi, afterEach } from "vitest";
import { announcementsPlace, messageTabAsked, messageTabPath, messageTabsFor } from "../messages-tabs";
import { canAccessScreen, ROLES } from "../../roles";

/**
 * MESSAGES' TABS (R13): Conversations for everybody, Announcements for the people who may post a notice, and WHO may is
 * the rule the old `/announcements` screen applies (`canAccessScreen(role, "announcements")`), never a second list.
 */
const keys = (role: (typeof ROLES)[number]) => messageTabsFor(role).map((t) => t.key);

describe("who is given which tab", () => {
  it("every role, as the role it is viewing as: Conversations always, Announcements exactly where the old screen opens", () => {
    for (const role of ROLES) {
      const mayPost = canAccessScreen(role, "announcements");
      expect(keys(role), role).toEqual(mayPost ? ["conversations", "announcements"] : ["conversations"]);
    }
    // The three people the console has, said plainly so a change to the rule is a change to this line.
    expect(keys("admin")).toEqual(["conversations", "announcements"]);
    expect(keys("assistant")).toEqual(["conversations", "announcements"]);
    expect(keys("player")).toEqual(["conversations"]);
  });

  it("asking for a tab you may not have gives Conversations, never a refusal and never the staff panel", () => {
    for (const role of ROLES) {
      const mayPost = canAccessScreen(role, "announcements");
      expect(messageTabAsked(role, "announcements"), role).toBe(mayPost ? "announcements" : "conversations");
      for (const other of [undefined, "", "conversations", "Announcements", "nonsense", "announcements "]) {
        expect(messageTabAsked(role, other), `${role} asking for ${JSON.stringify(other)}`).toBe("conversations");
      }
    }
  });

  it("each tab has its own address, and the default tab is the bare /messages", () => {
    expect(messageTabsFor("admin").map(messageTabPath)).toEqual(["/messages", "/messages?tab=announcements"]);
  });

  it("the notices are drawn in ONE place for each state of the switch", () => {
    expect(announcementsPlace(true)).toBe("messages");
    expect(announcementsPlace(false)).toBe("announcements");
  });
});

describe("CONTROL: the tab follows the rule, so changing the rule changes the tab", () => {
  afterEach(() => {
    vi.doUnmock("../../roles");
    vi.resetModules();
  });

  it("with a player planted in the announcements rule, a player is given the tab (the test can go red)", async () => {
    vi.resetModules();
    vi.doMock("../../roles", () => ({ canAccessScreen: (_role: string, key: string) => key === "announcements" }));
    const planted = await import("../messages-tabs");
    expect(planted.messageTabsFor("player").map((t) => t.key)).toEqual(["conversations", "announcements"]);
    expect(planted.messageTabAsked("player", "announcements")).toBe("announcements");
  });
});
