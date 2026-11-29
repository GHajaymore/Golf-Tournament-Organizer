import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { announcementsPlace } from "@/lib/domain/messages-tabs";
import { relocate, ROOMS, SCREEN_KEYS, type ScreenKey } from "@/lib/domain/console-merges";
import { ROLES } from "@/lib/roles";
import { readSource } from "./source";

/**
 * THE NOTICES' PANEL IS MOUNTED ONCE AT A TIME (R13; CLAUDE.md, "the old screen obeys the same boolean").
 *
 * Posting a notice has one control set, `AnnouncementsClient`, and one place that draws it, `AnnouncementsPanel`. Two
 * pages may draw the panel, and each does so behind `announcementsPlace(<Messages shown>)`: Messages' Announcements tab
 * while Messages is shown, the old screen while it is not. A third mount, or a mount that skips the boolean, would put
 * the composer on two screens at once (a notice posted twice) or on none (a door that leads nowhere).
 */

/** Source files under a folder, as paths from the repository root. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(path);
  }
  return out;
}

/** The files, among `files`, that mount `<Name`, each read with its comments stripped. */
function mountsOf(name: string, files: readonly { file: string; src: string }[]): string[] {
  return files.filter((f) => new RegExp(`<${name}[\\s/>]`).test(f.src)).map((f) => f.file);
}

const read = (files: string[]) => files.map((file) => ({ file, src: readSource(...file.split("/")) }));
const FILES = read([...sourceFiles("src/app"), ...sourceFiles("src/components")]);

describe("the panel and its client are mounted where the design says, and nowhere else", () => {
  it("AnnouncementsClient is mounted only by AnnouncementsPanel", () => {
    expect(mountsOf("AnnouncementsClient", FILES)).toEqual(["src/components/messages/AnnouncementsPanel.tsx"]);
  });

  it("AnnouncementsPanel is mounted only by Messages' page and the old Announcements page, each behind announcementsPlace", () => {
    const mounts = mountsOf("AnnouncementsPanel", FILES).sort();
    expect(mounts).toEqual(["src/app/(app)/announcements/page.tsx", "src/app/(app)/messages/page.tsx"]);
    for (const file of mounts) {
      const src = FILES.find((f) => f.file === file)!.src;
      expect(src, `${file} does not ask announcementsPlace( for the one boolean`).toMatch(/announcementsPlace\(/);
    }
  });

  it("CONTROL: a planted third mount is found, and so is a mount that never asks the place", () => {
    const planted = [...FILES, { file: "src/app/(app)/zz-planted/page.tsx", src: "export default function P() { return <AnnouncementsPanel eventId=\"x\" />; }" }];
    expect(mountsOf("AnnouncementsPanel", planted)).toHaveLength(3);
    expect(mountsOf("AnnouncementsClient", [...FILES, { file: "src/components/zz.tsx", src: "<AnnouncementsClient items={[]} />" }])).toHaveLength(2);
    expect("export default function P() { return <AnnouncementsPanel eventId=\"x\" />; }").not.toMatch(/announcementsPlace\(/);
  });

  it("switched off, Messages returns today's page BEFORE `?tab=` is read (the query is ignored, not obeyed)", () => {
    const src = readSource("src", "app", "(app)", "messages", "page.tsx");
    const off = src.indexOf('announcementsPlace(shown.has("messages")) !== "messages"');
    const read = src.indexOf("(await searchParams).tab");
    expect(off, "the switched-off return is gone").toBeGreaterThan(-1);
    expect(read, "the tab is no longer read from searchParams").toBeGreaterThan(-1);
    expect(off, "?tab= is read before the switched-off return").toBeLessThan(read);
  });

  it("the panel draws no heading of its own (layout.spec holds a screen to exactly one h1)", () => {
    expect(readSource("src", "components", "messages", "AnnouncementsPanel.tsx")).not.toMatch(/<h1\b/);
  });
});

describe("the panel's door is the tab while Messages is shown, and the old page otherwise, for every role", () => {
  it("through relocate, for every role: staff land on the tab, nobody is sent anywhere while it is off", () => {
    const ON = new Set<ScreenKey>(["messages"]);
    for (const role of ROLES) {
      const staff = role !== "player";
      expect(relocate({ href: "/announcements", role }, ON), `${role}, Messages shown`).toBe(staff ? "/messages?tab=announcements" : "/announcements");
      expect(relocate({ href: "/announcements", role }, new Set()), `${role}, Messages not shown`).toBe("/announcements");
    }
    // The boolean the pages obey names the same two places the door does.
    expect(announcementsPlace(true)).toBe("messages");
    expect(announcementsPlace(false)).toBe("announcements");
    expect(ROOMS.messages.paths).toEqual(["/messages"]);
    expect(SCREEN_KEYS).toContain("messages");
  });
});
