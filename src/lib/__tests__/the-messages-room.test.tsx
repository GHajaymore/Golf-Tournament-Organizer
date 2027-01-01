import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

/** What becomes of the next press: refused in these words; never sent; stored and its answer lost; or on its way until the club is let answer. */
type How = { refuse: string } | "no signal" | "stored, answer lost" | "on its way";
type Held = { scope: string; title: string; kind: string; label: string; bodies: string[] };

/** The club's side of the screen: what it holds, which doors were knocked on, and how the next presses are answered. */
const club = vi.hoisted(() => ({
  threads: {} as Record<string, Held>,
  doors: [] as string[],
  next: [] as How[],
  waiting: [] as (() => void)[],
  /** Conversations that do not open. */
  shut: [] as string[],
  /** Whether each conversation opened was asked for from its newest end. */
  newest: [] as boolean[],
}));
const TOO_LONG = "Keep it under 4000 characters.";
const lost = () => new TypeError("Failed to fetch");

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => "/messages",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/bring-into-view", () => ({ bringIntoView: () => {} })); // it measures the page, and this one is not laid out
vi.mock("@/components/DraftAssistant", () => ({ DraftAssistant: () => null })); // it has a test of its own
vi.mock("@/app/actions/messaging", async () => {
  const { cleanMessageBody } = await import("@/lib/domain/messaging");
  /** One message through one door, judged by the club's own judge of its words. */
  const through = async (door: string, scope: string, body: string) => {
    club.doors.push(door);
    const how = club.next.shift();
    if (how === "no signal") throw lost();
    const clean = cleanMessageBody(body);
    if (!clean.ok) return { ok: false, error: clean.error };
    if (how && typeof how === "object") return { ok: false, error: how.refuse };
    if (how === "on its way") await new Promise<void>((go) => void club.waiting.push(go));
    const id = Object.keys(club.threads).find((t) => club.threads[t].scope === scope);
    if (!id) return { ok: false, error: "You can't post there." };
    club.threads[id].bodies.push(clean.text);
    if (how === "stored, answer lost") throw lost();
    return { ok: true, threadId: id };
  };
  return {
    readThread: async (id: string, newest = false) => {
      club.newest.push(newest);
      const t = club.threads[id];
      if (club.shut.includes(id)) throw lost();
      if (!t) return null;
      const messages = t.bodies.map((body, i) => ({ id: `${id}-${i}`, authorName: "zz Robin", body, createdAt: 0, editedAt: null, mine: i % 2 === 1, guest: false }));
      return { id, scopeKey: t.scope, kind: t.kind, title: t.title, label: t.label, canPost: true, mutedWords: "", messages };
    },
    markThreadRead: async () => {},
    sendMessage: (scope: string, body: string) => through("sendMessage", scope, body),
    broadcastToScope: async (scope: string, body: string) =>
      /^(direct|desk):/.test(scope) ? (club.doors.push("broadcastToScope"), { ok: false, error: "You can't broadcast there." }) : through("broadcastToScope", scope, body),
    startDirectThread: (_people: string[], body: string) => through("startDirectThread", "direct:zz-robin", body),
    broadcastWithText: async (scope: string, body: string) => ({ ...(await through("broadcastWithText", scope, body)), texted: 12, failed: 2 }),
    previewSmsBroadcast: async () => null,
    setMyMessagesOptOut: async () => {
      if (club.next.shift()) throw lost();
      return { ok: true };
    },
    setMySmsOptIn: async () => ({ ok: true }),
  };
});
vi.mock("@/app/actions/tournament", () => ({
  addAnnouncement: async () => {
    club.doors.push("addAnnouncement");
    const how = club.next.shift();
    if (how === "no signal") throw lost();
    return typeof how === "object" ? { ok: false, error: how.refuse } : { ok: true };
  },
  toggleAnnouncementPin: async () => ({ ok: true }),
  removeAnnouncement: async () => ({ ok: true }),
}));

import { AnnouncementsClient } from "@/components/AnnouncementsClient";
import { MessagesClient } from "@/components/MessagesClient";
import { MessagesRoom } from "@/components/messages/MessagesRoom";
import { NEW_ACT_MS } from "@/components/room/useJustChanged";
import { pressFailureWords } from "@/lib/press-in-words";
import { act, pressable, type Pressable } from "./pressable";
import { ALL_WELL, phoneHasNoSignal, theClubAnswers } from "./the-press-check";

/**
 * THE MESSAGES ROOM (page 77), pressed as the secretary presses it: who it is for, the words, Send; and what the screen holds when a
 * send is refused, lost, or still on its way. The rows are section 6 of the page and the UI/UX Lead's decisions of 1 Jan 2027, section 8.
 * The same screen with the room off is today's, and is asked for what it drew before.
 */
type Screen = Awaited<ReturnType<typeof pressable>>;
const PEOPLE = [{ name: "zz Robin", id: "zz-robin" }];
const COMPOSABLE = [
  { key: "club:zz", label: "Everyone at the club", kind: "club" },
  { key: "event:zz", label: "Everyone in this tournament", kind: "event" },
  { key: "flight:a", label: "Flight A", kind: "flight" },
  { key: "flight:b", label: "Flight B", kind: "flight", empty: true },
];
const listed = () =>
  Object.entries(club.threads).map(([id, t]) => ({
    id, scopeKey: t.scope, kind: t.kind as never, title: t.title, label: t.label, lastMessageAt: 0, unread: 0, canPost: true, preview: t.bodies.at(-1) ?? "",
  }));
const talk = () => <MessagesClient threads={listed()} composable={COMPOSABLE} people={PEOPLE} isStaff />;
const inTheRoom = (children: ReactNode, more: { first?: string; archived?: boolean } = {}) => (
  <MessagesRoom event="zz Heath Spring Medal" first={more.first ?? "New message"} archived={more.archived ?? false} tabs={null}>
    {children}
  </MessagesRoom>
);

let on: Screen;
const answered = () => act(async () => void (await vi.advanceTimersByTimeAsync(1)));
const draw = async (screen: Parameters<typeof pressable>[0]) => {
  on = await pressable(screen);
  await answered();
};
const press = async (name: string | RegExp) => {
  on.press(on.button(name));
  await answered();
};
const box = () => on.find("the text box", (n) => n.props.placeholder === "Message…");
/** Typing takes longer than the second in which a Dock press that has just become Send takes nothing. */
const type = (words: string, into = box()) => {
  act(() => void vi.advanceTimersByTime(NEW_ACT_MS));
  on.fire(into, "onChange", { target: { value: words } });
};
const enter = () => on.fire(box(), "onKeyDown", { key: "Enter", shiftKey: false, preventDefault: () => {} });
/** The club answers every press still on its way. */
const letThemAnswer = async () => {
  club.waiting.splice(0).forEach((go) => go());
  await answered();
};
const words = () => box().props.value;
const dock = () => on.find("the Dock", (n) => n.hasAttribute("data-dock")).textContent;
const there = (is: (n: Pressable) => boolean) => on.box.all().filter((n) => n.nodeType === 1 && is(n));
const named = (name: string) => there((n) => n.nodeName === "BUTTON" && n.textContent === name);
const off = (name: string) => on.button(name).props["aria-disabled"] === true;
const stored = (id: string) => club.threads[id].bodies;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  club.threads = {
    field: { scope: "event:zz", title: "Everyone in this tournament", kind: "event", label: "Everyone in this tournament", bodies: ["zz first"] },
    a: { scope: "flight:a", title: "Flight A", kind: "flight", label: "Your flight", bodies: ["zz A tees at 8"] },
    b: { scope: "flight:b", title: "Flight B", kind: "flight", label: "Your flight", bodies: ["zz B tees at 9"] },
    robin: { scope: "direct:zz-robin", title: "zz Robin", kind: "direct", label: "Direct message", bodies: ["zz hello"] },
  };
  for (const list of [club.doors, club.next, club.waiting, club.shut, club.newest]) list.length = 0;
  theClubAnswers(ALL_WELL);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  on.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("one Dock, and one press in it", () => {
  it("New message opens the composer with Cancel and Send, and Cancel throws its words away and brings the list back", async () => {
    await draw(inTheRoom(talk()));
    expect(dock()).toBe("New message");
    await press("New message");
    expect(dock()).toBe("CancelSend");
    expect(there((n) => n.textContent.startsWith("Flight A") && n.nodeName === "BUTTON")).toEqual([]);
    expect(on.text()).toContain("Going to everyone in this tournament.");
    type("zz never sent");
    await press("Cancel");
    expect(dock()).toBe("New message");
    on.button(/^Flight A/);
    await press("New message");
    expect(words()).toBe("");
    expect(club.doors).toEqual([]);
  });

  it("a thread's press is Send from the press that opens it, off until there are words, and Send again after a send", async () => {
    await draw(inTheRoom(talk()));
    on.press(on.button(/^Flight A/));
    expect(dock(), "before the thread has come").toBe("Send");
    await answered();
    expect(off("Send")).toBe(true);
    await press("Send");
    expect(club.doors, "nothing typed, nothing sent").toEqual([]);
    type("zz moved to 8:20");
    expect(off("Send")).toBe(false);
    await press("Send");
    expect(stored("a")).toEqual(["zz A tees at 8", "zz moved to 8:20"]);
    expect(on.text()).toContain("zz moved to 8:20");
    expect(words()).toBe("");
    expect(dock()).toBe("Send");
    expect(off("Send")).toBe(true);
  });

  it("a new message opens its conversation with the message in it, and the press there is Send drawn off, never New message", async () => {
    await draw(inTheRoom(talk()));
    await press("New message");
    type("zz play is delayed");
    await press("Send");
    expect(on.text()).toContain("zz play is delayed");
    expect(dock()).toBe("Send");
    expect(off("Send")).toBe(true);
  });

  it("a refusal is said in the Dock, once, and the words stay", async () => {
    await draw(inTheRoom(talk()));
    await press(/^Flight A/);
    type("zz moved");
    club.next.push({ refuse: "zz refused" }, { refuse: "zz refused" });
    await press("Send");
    expect(dock()).toBe("zz refusedSend");
    expect(on.text().split("zz refused")).toHaveLength(2);
    expect(words()).toBe("zz moved");
  });

  it("4,001 characters in the composer: the limit, in the Dock", async () => {
    await draw(inTheRoom(talk()));
    await press("New message");
    type("z".repeat(4001));
    await press("Send");
    expect(dock()).toBe(`${TOO_LONG}CancelSend`);
    expect(stored("field")).toEqual(["zz first"]);
  });
});

describe("a thread opens at its newest, and is pulled down only from there", () => {
  const thread = () => on.find("the thread", (n) => n.props.className === "r-thread");
  const scrolledTo = (top: number) => on.fire(thread(), "onScroll", { currentTarget: Object.assign(thread(), { scrollHeight: 900, clientHeight: 300, scrollTop: top }) });

  it.each([
    ["the newest in view", 600, 900],
    ["reading older ones", 100, 100],
  ])("%s", async (_what, at, after) => {
    await draw(inTheRoom(talk()));
    await press(/^Flight A/);
    scrolledTo(at);
    type("zz moved");
    await press("Send");
    expect(stored("a")).toHaveLength(2);
    expect((thread() as unknown as { scrollTop: number }).scrollTop).toBe(after);
  });
});

describe("the archive of a lapsed club", () => {
  it("draws no Dock; an old thread opens and reads, goes back, and nothing can be sent", async () => {
    await draw(inTheRoom(talk(), { archived: true }));
    const noDock = () => expect(there((n) => n.hasAttribute("data-dock"))).toEqual([]);
    noDock();
    expect(on.button(/^Flight A/).hasAttribute("data-reads")).toBe(true);
    await press(/^Flight A/);
    noDock();
    expect(on.text()).toContain("zz A tees at 8");
    expect(there((n) => n.nodeName === "TEXTAREA")).toEqual([]);
    expect(named("Send")).toEqual([]);
    expect(on.button(/Back$/).hasAttribute("data-reads")).toBe(true);
    await press(/Back$/);
    on.button(/^Flight B/);
    expect(club.doors).toEqual([]);
  });
});

describe("a notice", () => {
  const notices = () => inTheRoom(<AnnouncementsClient items={[]} />, { first: "Post" });
  const notice = (placeholder: RegExp) => on.find(String(placeholder), (n) => placeholder.test(String(n.props.placeholder ?? "")));

  it("both boxes empty, then only a message: each is asked for its title, and nothing is posted", async () => {
    await draw(notices());
    expect(dock()).toBe("Post");
    await press("Post");
    expect(on.text()).toContain("Add a title before posting.");
    type("zz carts on paths only", on.find("the message", (n) => n.nodeName === "TEXTAREA"));
    await press("Post");
    expect(on.text()).toContain("Give this a title. It is the line players see on their Today screen.");
    expect(club.doors).toEqual([]);
  });

  it("refused by the club: in the Dock, and the words stay", async () => {
    await draw(notices());
    type("zz Round 2 times", notice(/tee times posted/));
    club.next.push({ refuse: "zz too many notices" });
    await press("Post");
    expect(dock()).toBe("zz too many noticesPost");
    expect(notice(/tee times posted/).props.value).toBe("zz Round 2 times");
  });
});

describe("every conversation keeps its own words, and one press sends once", () => {
  it("Enter twice on the same words: one message", async () => {
    await draw(inTheRoom(talk()));
    await press(/^Flight A/);
    type("zz tee moved");
    club.next.push("on its way");
    enter();
    enter();
    expect(dock()).toBe("Sending…");
    await letThemAnswer();
    expect(club.doors).toEqual(["sendMessage"]);
    expect(stored("a")).toEqual(["zz A tees at 8", "zz tee moved"]);
  });

  it("words typed for Flight A are not in Flight B's box, and are there again in A's", async () => {
    await draw(inTheRoom(talk()));
    await press(/^Flight A/);
    type("zz for A");
    await press(/Back$/);
    await press(/^Flight B/);
    expect(words()).toBe("");
    expect(off("Send")).toBe(true);
    await press(/Back$/);
    await press(/^Flight A/);
    expect(words()).toBe("zz for A");
  });

  it("a send takes only the words that went, from the conversation they went from", async () => {
    await draw(inTheRoom(talk()));
    await press(/^Flight A/);
    type("zz moved");
    club.next.push("on its way");
    await press("Send");
    type("zz moved and bring an umbrella");
    await press(/Back$/);
    await press(/^Flight B/);
    type("zz for B");
    await letThemAnswer();
    expect(on.text(), "still in Flight B").toContain("zz B tees at 9");
    expect(words()).toBe("zz for B");
    await press(/Back$/);
    await press(/^Flight A/);
    expect(on.text()).toContain("zz moved");
    expect(words()).toBe("and bring an umbrella");
  });

  it("a refusal stays with the conversation it was about", async () => {
    await draw(inTheRoom(talk()));
    await press(/^Flight A/);
    type("zz moved");
    club.next.push({ refuse: "zz refused" }, { refuse: "zz refused" });
    await press("Send");
    await press(/Back$/);
    expect(dock()).toBe("New message");
    await press(/^Flight B/);
    expect(dock()).toBe("Send");
  });
});

describe("a send that fails says why in the Dock, and keeps the words", () => {
  const SAID_LOST = pressFailureWords("lost", { not: "Not sent" });

  it("no signal: Not sent, in the page's own words", async () => {
    await draw(inTheRoom(talk()));
    await press("New message");
    type("zz play is delayed");
    phoneHasNoSignal();
    club.next.push("no signal");
    await press("Send");
    expect(dock()).toBe("Not sent, because there is no signal. What you entered is still on this screen. Press it again when the signal is back.CancelSend");
    expect(words()).toBe("zz play is delayed");
    expect(stored("field")).toEqual(["zz first"]);
  });

  it.each([
    ["from the composer to the whole field", /^New message$/, "field", "CancelSend"],
    ["from a reply", /^Flight A/, "a", "Send"],
  ])("the answer lost %s: one message stored, never sent again through the other door, and the text stays", async (_what, open, id, presses) => {
    await draw(inTheRoom(talk()));
    await press(open);
    type("zz play is delayed");
    club.next.push("stored, answer lost");
    await press("Send");
    expect(stored(id).filter((m) => m === "zz play is delayed")).toHaveLength(1);
    expect(club.doors).toEqual(["sendMessage"]);
    expect(dock()).toBe(SAID_LOST + presses);
    expect(words()).toBe("zz play is delayed");
  });

  it("4,001 characters to one person: the limit, not that staff cannot broadcast there", async () => {
    await draw(inTheRoom(talk()));
    await press(/^zz Robin/);
    type("z".repeat(4001));
    await press("Send");
    expect(dock()).toBe(`${TOO_LONG}Send`);
    expect(club.doors).toEqual(["sendMessage"]);
  });

  it("a flight the organizer is not in is still written to, by the other door", async () => {
    await draw(inTheRoom(talk()));
    await press(/^Flight B/);
    type("zz B now at 9:10");
    club.next.push({ refuse: "You can't post there." });
    await press("Send");
    expect(club.doors).toEqual(["sendMessage", "broadcastToScope"]);
    expect(stored("b")).toEqual(["zz B tees at 9", "zz B now at 9:10"]);
  });

  it("sent, and the conversation could not be read again: it is called sent", async () => {
    await draw(inTheRoom(talk()));
    await press(/^Flight A/);
    type("zz moved");
    club.shut.push("a");
    await press("Send");
    expect(stored("a")).toEqual(["zz A tees at 8", "zz moved"]);
    expect(words()).toBe("");
    expect(dock()).toMatch(/Sent\. Open this conversation again to see it\.Send$/);
  });
});

describe("a conversation that does not open", () => {
  it("says so, and opens when it is pressed again", async () => {
    await draw(inTheRoom(talk()));
    club.shut.push("a");
    await press(/^Flight A/);
    expect(dock()).toBe("This conversation did not open. Check the signal, then press it again.New message");
    club.shut.length = 0;
    await press(/^Flight A/);
    expect(on.text()).toContain("zz A tees at 8");
    expect(dock()).toBe("Send");
  });

  it("opened, it asks for its newest messages; today's screen asks as it did", async () => {
    await draw(inTheRoom(talk()));
    await press(/^Flight A/);
    expect(club.newest).toEqual([true]);
    on.close();
    await draw(talk());
    await press(/^Flight A/);
    expect(club.newest).toEqual([true, false]);
  });
});

describe("the room's other presses fail in words too", () => {
  it("a setting", async () => {
    await draw(inTheRoom(talk()));
    await press(/Message settings$/);
    phoneHasNoSignal();
    club.next.push("no signal");
    const first = there((n) => n.props.type === "checkbox")[0];
    on.fire(first, "onChange", { target: { checked: true } });
    await answered();
    expect(on.text()).toContain("Not saved, because there is no signal. Press it again when the signal is back.");
    expect(there((n) => n.props.type === "checkbox")[0].props.checked).toBe(false);
  });

  it("a notice keeps its words", async () => {
    await draw(inTheRoom(<AnnouncementsClient items={[]} />, { first: "Post" }));
    const title = () => on.find("the title", (n) => /tee times posted/.test(String(n.props.placeholder ?? "")));
    type("zz Round 2 times", title());
    phoneHasNoSignal();
    club.next.push("no signal");
    await press("Post");
    expect(dock()).toBe("Not posted, because there is no signal. What you entered is still on this screen. Press it again when the signal is back.Post");
    expect(title().props.value).toBe("zz Round 2 times");
  });
});

describe("what the room says that today's screen does not", () => {
  const choose = (key: string) => on.fire(on.find("the groups", (n) => n.props["aria-label"] === "Send to a group"), "onChange", { target: { value: key } });

  it("a flight nobody is in yet is said to be empty, beside who it is going to; one with players is not", async () => {
    await draw(inTheRoom(talk()));
    await press("New message");
    choose("flight:a");
    expect(on.text()).toContain("Going to everyone in Flight A.");
    expect(on.text()).not.toContain("Nobody is in it yet.");
    choose("flight:b");
    expect(on.text()).toContain("Going to everyone in Flight B. Nobody is in it yet.");
  });

  it("a message sent as a text too: how many texts went and how many failed, until the conversation is left", async () => {
    await draw(inTheRoom(talk()));
    await press("New message");
    type("zz play is delayed");
    on.fire(on.find("the text box to tick", (n) => n.props.type === "checkbox"), "onChange", { target: { checked: true } });
    await press("Send + text");
    expect(club.doors).toEqual(["broadcastWithText"]);
    expect(dock()).toMatch(/Sent in the app\. Texts: 12 sent, 2 failed\.Send$/);
    await press(/Back$/);
    await press(/^Everyone in this tournament/);
    expect(dock()).toBe("Send");
  });

  it("with no conversation it does not point above itself; today's screen does, where its press is", async () => {
    club.threads = {};
    await draw(inTheRoom(talk()));
    expect(on.text()).toContain("No conversations yet.");
    on.close();
    await draw(talk());
    expect(on.text()).toContain("No conversations yet — start one above.");
    await press(/New message$/);
    on.fire(on.find("the groups", (n) => n.props["aria-label"] === "Send to a group"), "onChange", { target: { value: "flight:b" } });
    expect(on.text()).not.toContain("Nobody is in it yet.");
  });
});

describe("with the room off, today's screen", () => {
  it("keeps its own buttons where they were, and has no Dock and no mark", async () => {
    await draw(talk());
    expect(there((n) => n.hasAttribute("data-dock") || n.hasAttribute("data-reads"))).toEqual([]);
    const text = on.text();
    expect(text.indexOf("New message")).toBeLessThan(text.indexOf("Flight A"));
    expect(text.indexOf("Message settings")).toBeLessThan(text.indexOf("Flight A"));
    await press(/New message$/);
    expect(named("Send")).toHaveLength(1);
    on.button(/^Flight A/);
    await press(/^Flight A/);
    expect(named("Send")).toHaveLength(1);
    type("zz moved");
    await press("Send");
    expect(stored("a")).toEqual(["zz A tees at 8", "zz moved"]);
    expect(words()).toBe("");
  });

  it("a notice has its own Post", async () => {
    await draw(<AnnouncementsClient items={[]} />);
    expect(named(" Post")).toHaveLength(1);
  });
});
