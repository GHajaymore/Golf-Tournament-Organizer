import { describe, it, expect } from "vitest";
import {
  postRefusal,
  postRefusalFor,
  refusalAfterEdit,
  canPost,
  cleanAnnouncement,
  cleanAnnouncementId,
  cleanPinFlag,
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
} from "../announcement-post";

describe("when an announcement can be posted", () => {
  it("lets a titled post through, with or without a message", () => {
    expect(postRefusal("Frost delay", "First tee 9:30")).toBeNull();
    // The message is genuinely optional — a title alone is a whole notice.
    expect(postRefusal("Halfway house is open", "")).toBeNull();
    expect(canPost("Frost delay", "")).toBe(true);
  });

  it("does not accept whitespace as a title", () => {
    // The server action trims before it decides, so a screen that accepted
    // spaces would post nothing and say it had.
    expect(canPost("   ", "First tee 9:30")).toBe(false);
    expect(canPost("\n\t ", "")).toBe(false);
  });
});

describe("what it says when it refuses", () => {
  /**
   * TWO DIFFERENT REFUSALS, and the distinction is the point of the module.
   *
   * The organizer who typed a message and no title has not forgotten a field —
   * they think the message IS the announcement, which is a reasonable reading
   * of a box labelled "Message". Telling them to "add a title" answers a
   * question they did not ask. Telling them the title is what players see on
   * their dashboard explains why the app wants one.
   *
   * Asserted as two DIFFERENT strings rather than two non-null values,
   * because "returns some message either way" is exactly what the silent
   * version would have satisfied if it had returned a constant.
   */
  it("explains what the title is FOR when a message was written without one", () => {
    const why = postRefusal("", "First tee 9:30, back nine start for groups 5-8.");
    expect(why).toBe("Give this a title. It is the line players see on their Today screen.");
  });

  it("just asks for one when nothing has been typed at all", () => {
    expect(postRefusal("", "")).toBe("Add a title before posting.");
  });

  it("distinguishes the two cases", () => {
    // The whole reason this is not a single constant string.
    expect(postRefusal("", "some message")).not.toBe(postRefusal("", ""));
  });

  it("never refuses silently", () => {
    // The fault this replaces: `addAnnouncement` returned on an untitled post
    // without a word, and the screen's Post button did nothing at all. Any
    // refusal must carry a sentence a person can act on.
    for (const [title, body] of [
      ["", ""],
      ["", "a message"],
      ["   ", ""],
    ] as const) {
      const why = postRefusal(title, body);
      expect(why, `refused ${JSON.stringify({ title, body })} with no reason`).toBeTruthy();
      expect(why!.length).toBeGreaterThan(10);
    }
  });
});

describe("the boundary: what arrives from a browser (B153)", () => {
  const NOT_UNDERSTOOD = "That request was not understood. Reload the page and try again.";

  it("accepts a good post, trimmed, with the pin defaulting to off", () => {
    expect(cleanAnnouncement("  Frost delay ", " First tee 9:30 ", undefined)).toEqual({
      ok: true,
      value: { title: "Frost delay", body: "First tee 9:30", pinned: false },
    });
    expect(cleanAnnouncement("Frost delay", "", true)).toEqual({ ok: true, value: { title: "Frost delay", body: "", pinned: true } });
  });

  it("holds the title to 120 and the message to 2000 characters, counted after trimming", () => {
    expect(ANNOUNCEMENT_TITLE_MAX).toBe(120);
    expect(ANNOUNCEMENT_BODY_MAX).toBe(2000);
    expect(cleanAnnouncement("t".repeat(120), "b".repeat(2000), false).ok).toBe(true);
    expect(cleanAnnouncement(`  ${"t".repeat(120)}  `, "", false).ok).toBe(true);
    expect(cleanAnnouncement("t".repeat(121), "", false)).toEqual({
      ok: false,
      error: "The title is at most 120 characters; this one is 121. Move the detail into the message.",
      field: "title",
    });
    expect(cleanAnnouncement("Frost delay", "b".repeat(2001), false)).toEqual({
      ok: false,
      error: "The message is at most 2000 characters; this one is 2001. Shorten it, or post it as two notices.",
      field: "body",
    });
    // The composer asks the same question, so it says the same thing before the press goes anywhere.
    expect(postRefusal("t".repeat(121), "")).toBe("The title is at most 120 characters; this one is 121. Move the detail into the message.");
  });

  it("refuses anything that is not a string title, a string message and a boolean pin, in words", () => {
    for (const args of [[undefined, "", false], [null, "", false], [5, "", false], [{}, "", false], ["T", null, false], ["T", ["x"], false], ["T", "", "true"], ["T", "", 0]] as unknown[][]) {
      expect(cleanAnnouncement(args[0], args[1], args[2]), JSON.stringify(args)).toEqual({ ok: false, error: NOT_UNDERSTOOD });
    }
  });

  it("checks an id and a pin flag for pinning and taking down", () => {
    expect(cleanAnnouncementId("cabc123")).toEqual({ ok: true, value: "cabc123" });
    for (const bad of [undefined, null, 7, {}, "", "  ", "x".repeat(65)]) {
      expect(cleanAnnouncementId(bad), String(bad)).toEqual({ ok: false, error: NOT_UNDERSTOOD });
    }
    expect(cleanPinFlag(true)).toEqual({ ok: true, value: true });
    expect(cleanPinFlag("true")).toEqual({ ok: false, error: NOT_UNDERSTOOD });
  });

  // B155: a refusal names the box it is about, so the screen can draw it under THAT box.
  it("names the field each refusal is about", () => {
    expect(postRefusalFor("", "")?.field).toBe("title");
    expect(postRefusalFor("", "A message and no title")?.field).toBe("title");
    expect(postRefusalFor("t".repeat(121), "")?.field).toBe("title");
    expect(postRefusalFor("Frost delay", "b".repeat(2001))).toEqual({
      error: "The message is at most 2000 characters; this one is 2001. Shorten it, or post it as two notices.",
      field: "body",
    });
    expect(postRefusalFor("Frost delay", "First tee 9:30")).toBeNull();
  });

  it("editing a box clears that box's refusal only", () => {
    const message = { error: "x", field: "body" as const };
    const title = { error: "y", field: "title" as const };
    expect(refusalAfterEdit(message, "body")).toBeNull();
    expect(refusalAfterEdit(message, "title")).toBe(message);
    expect(refusalAfterEdit(title, "title")).toBeNull();
    expect(refusalAfterEdit(title, "body")).toBe(title);
    expect(refusalAfterEdit(null, "body")).toBeNull();
    // No field: about the whole notice, drawn under the title, so the title clears it and the message does not.
    const whole = { error: "z" };
    expect(refusalAfterEdit(whole, "title")).toBeNull();
    expect(refusalAfterEdit(whole, "body")).toBe(whole);
  });
});
