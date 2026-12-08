import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GUIDE_STEPS, type GuideSection } from "../guide-steps";
import { PLAYER_HELP_TOPICS } from "../player-help";
import { REDESIGN_GUIDE } from "../guide/redesign";
import { NAV, itemLabel } from "../nav";
import { REDESIGN_ROOM_NAMES } from "../room-names";
import { ALL_PLAYER_SCREENS } from "../player-nav";
import { readSource } from "./source";
import { KNOWN_HELP_VIOLATIONS } from "./help-contract-known";

/**
 * THE HELP CONTRACT (help-audit fix 15, 8 Dec 2026), a ratchet.
 *
 * On 7 Dec a renamed ROOM went stale in the guide and no test caught it: the tests hold a [[button]] to the label its screen draws
 * and nothing held a room's NAME to anything. This holds the organizer's guide (`guide-steps.ts`), its redesign variants
 * (`guide/redesign/*`) and the player's Help (`player-help.ts`), read as DATA, to three rules:
 *
 *   a. a path resolves     every `where` line is a chain of places that all exist (a nav item, a menu section, a redesign room, a
 *                          phase word), and every `href` or `/path` a text carries is a real route under `src/app`
 *   b. a room has ONE name no text names a room by a name the redesign retired (`room-names.ts` gives each room's new name:
 *                          "Tournament details" is "Event details", "Prizes & payouts" is "Prizes & side games", "Tee sheet" is
 *                          "Tee times & draw"); a phase word or an act word is not a room and is never flagged
 *   c. a variant says what   a redesign variant names the guide parts it replaces, each a real part of the guide; a variant that
 *                          replaces nothing must not reuse the number of a part that is still there
 *
 * RATCHET. Today's violations are in `help-contract-known.ts`, each with its line and the pull request expected to fix it. A NEW
 * violation fails; a known violation that is fixed but still listed fails too, so the list only ever shrinks. To fix one, change
 * the guide and delete its line in the same pull request.
 */

// ---- the vocabulary: what a text may call a place ---------------------------------------------------------------------------

/** Phase words (the stepper's track) and act words (what a button does): never rooms, never flagged. */
const PHASE_WORDS = ["Set up", "Tee times", "Draw", "Lineups", "This week", "Play", "Results", "Done", "Now", "Needs you", "To do"];
const ACT_WORDS = ["Launch tournament", "Publish the tee sheet", "Open score entry", "Make results final", "Complete", "Reopen"];
/** Places a `where` line may start from that are not nav items: the menu's own groupings and the owner console. */
const WHERE_EXTRAS = ["This event", "The round in play", "The owner console, /owner", "Content", "Demo club", "What's next", "Copy last event", "Set up with a few questions"];

function roomVocabulary(): Set<string> {
  const names = new Set<string>();
  for (const section of NAV) {
    if (section.label) names.add(section.label);
    for (const item of section.items) {
      names.add(itemLabel(item, false));
      names.add(itemLabel(item, true));
    }
  }
  for (const s of ALL_PLAYER_SCREENS) names.add(s.label);
  for (const n of Object.values(REDESIGN_ROOM_NAMES)) names.add(n);
  for (const n of [...PHASE_WORDS, ...ACT_WORDS, ...WHERE_EXTRAS]) names.add(n);
  return names;
}

/** Old names the redesign retired: a nav item's name where `room-names.ts` gives that room another. */
function retiredRoomNames(): Array<{ name: string; now: string }> {
  const out: Array<{ name: string; now: string }> = [];
  for (const section of NAV) {
    for (const item of section.items) {
      const now = REDESIGN_ROOM_NAMES[item.href.split(/[?#]/)[0]];
      if (now && now !== item.label) out.push({ name: item.label, now });
    }
  }
  return out;
}

// ---- the data, flattened ----------------------------------------------------------------------------------------------------

interface Said {
  /** Where it is said: `guide:<section id>`, `variant:<screen>/<section id>`, `help:<topic id>`. */
  at: string;
  kind: string;
  text: string;
}

function strings(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, into);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, into);
  return into;
}

function sayings(sections: readonly GuideSection[], prefix: string): Said[] {
  const out: Said[] = [];
  for (const s of sections) {
    out.push({ at: `${prefix}${s.id}`, kind: "title", text: s.title });
    for (const b of s.blocks) {
      for (const text of strings(b.kind === "table" ? [b.head, b.rows] : "text" in b ? b.text : "items" in b ? b.items : [])) {
        out.push({ at: `${prefix}${s.id}`, kind: b.kind, text });
      }
    }
  }
  return out;
}

function everythingSaid(): Said[] {
  const guide = sayings(GUIDE_STEPS, "guide:");
  const variants = REDESIGN_GUIDE.flatMap((v) => sayings(v.sections, `variant:${v.screen}/`));
  const help = PLAYER_HELP_TOPICS.flatMap((t) => [t.question, ...t.steps].map((text) => ({ at: `help:${t.id}`, kind: "help", text })));
  return [...guide, ...variants, ...help];
}

// ---- the three rules, each returning violation KEYS (stable, no line numbers) -----------------------------------------------

/** A `where` line's places: split on the arrow, a dash tail and brackets dropped. */
function wherePlaces(text: string): string[] {
  return text
    .split("→")
    .map((p) =>
      p
        .replace(/\s+[—–]\s+.*$/, "")
        .replace(/\s*\(.*?\)/g, "")
        .replace(/\[\[|\]\]/g, "")
        .trim(),
    )
    .filter(Boolean);
}

/** Does a path name a page under `src/app`? Route groups `(x)` cost no segment; a `[param]` folder takes any one segment. */
export function routeExists(path: string, root = join(process.cwd(), "src", "app")): boolean {
  const walk = (dir: string, segs: string[]): boolean => {
    if (segs.length === 0) {
      return existsSync(join(dir, "page.tsx")) || readdirSync(dir, { withFileTypes: true }).some((d) => d.isDirectory() && /^\(.+\)$/.test(d.name) && walk(join(dir, d.name), segs));
    }
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      if (/^\(.+\)$/.test(d.name)) {
        if (walk(join(dir, d.name), segs)) return true;
      } else if (d.name === segs[0] || /^\[[^\]]+\]$/.test(d.name)) {
        if (walk(join(dir, d.name), segs.slice(1))) return true;
      }
    }
    return false;
  };
  const segs = path.split(/[?#]/)[0].split("/").filter(Boolean);
  return walk(root, segs);
}

export function ruleA(said: Said[], vocabulary = roomVocabulary(), routeOk = (p: string) => routeExists(p)): string[] {
  const out = new Set<string>();
  for (const s of said) {
    if (s.kind === "where") {
      for (const place of wherePlaces(s.text)) {
        const known = [...vocabulary].some((v) => place === v || place.toLowerCase() === v.toLowerCase());
        const path = place.match(/\/[a-z][a-z/-]*$/)?.[0];
        if (!known && !(path && routeOk(path))) out.add(`${s.at} | where | ${place}`);
      }
    }
    // A bare `/path` in running text is a link to a page; it must be one.
    for (const m of s.text.matchAll(/(?:^|[\s("])(\/(?:owner|play|me|dashboard|tournaments|roster|guide|faq|interest|start|demo)[a-z/-]*)/g)) {
      if (!routeOk(m[1])) out.add(`${s.at} | path | ${m[1]}`);
    }
  }
  return [...out];
}

export function ruleAHrefs(hrefs: string[], routeOk = (p: string) => routeExists(p)): string[] {
  return hrefs.filter((h) => !routeOk(h)).map((h) => `help-href | ${h}`);
}

export function ruleB(said: Said[], retired = retiredRoomNames()): string[] {
  const out = new Set<string>();
  for (const s of said) {
    for (const { name, now } of retired) {
      const re = new RegExp(`(?<![A-Za-z])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z])`);
      if (re.test(s.text)) out.add(`${s.at} | ${name} -> ${now}`);
    }
  }
  return [...out];
}

export function ruleC(
  variants: ReadonlyArray<{ screen: string; replaces: string[]; sections: GuideSection[] }> = REDESIGN_GUIDE,
  base: readonly GuideSection[] = GUIDE_STEPS,
): string[] {
  const out: string[] = [];
  const ids = new Set(base.map((s) => s.id));
  const parts = new Set(base.map((s) => s.part));
  for (const v of variants) {
    for (const r of v.replaces) if (!ids.has(r)) out.push(`variant:${v.screen} | replaces an id the guide lacks | ${r}`);
    if (v.replaces.length === 0) {
      for (const s of v.sections) if (parts.has(s.part)) out.push(`variant:${v.screen} | replaces nothing yet reuses ${s.part} | ${s.id}`);
    }
  }
  return out;
}

// ---- the contract, ratcheted -------------------------------------------------------------------------------------------------

const hrefsOfHelp = () => [...new Set(PLAYER_HELP_TOPICS.map((t) => t.href))];

function allViolations(): string[] {
  return [...ruleA(everythingSaid()), ...ruleAHrefs(hrefsOfHelp()), ...ruleB(everythingSaid()), ...ruleC()].sort();
}

describe("the help contract: the guide and the player's Help, held to the rooms", () => {
  it("has no violation that is not already on the known list", () => {
    if (process.env.HELP_CONTRACT_DUMP) writeFileSync(process.env.HELP_CONTRACT_DUMP, allViolations().join("\n"));
    const known = new Set(KNOWN_HELP_VIOLATIONS.map((k) => k.key));
    const fresh = allViolations().filter((v) => !known.has(v));
    expect(fresh, `NEW help violations (fix the text; do not add to the known list):\n${fresh.join("\n")}`).toEqual([]);
  });

  it("lists no violation that has been fixed (the list only shrinks)", () => {
    const now = new Set(allViolations());
    const fixed = KNOWN_HELP_VIOLATIONS.filter((k) => !now.has(k.key)).map((k) => k.key);
    expect(fixed, `fixed but still listed in help-contract-known.ts: delete these lines\n${fixed.join("\n")}`).toEqual([]);
  });

  it("gives every known violation a line and the pull request expected to fix it, and none twice", () => {
    const keys = KNOWN_HELP_VIOLATIONS.map((k) => k.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of KNOWN_HELP_VIOLATIONS) {
      expect(k.line, k.key).toBeGreaterThan(0);
      expect(k.fixedBy.trim().length, k.key).toBeGreaterThan(3);
    }
  });

  // The CONTROLS: each rule finds a planted fault, so a rule that finds nothing is known to be able to find something.
  describe("each rule can fail", () => {
    const fake = (kind: string, text: string): Said => ({ at: "guide:fake", kind, text });
    it("a: a where line naming a room that does not exist, and a path that is not a route", () => {
      expect(ruleA([fake("where", "Set up → Imaginary room")])).toEqual(["guide:fake | where | Imaginary room"]);
      expect(ruleA([fake("where", "Set up → Entries")])).toEqual([]);
      expect(ruleA([fake("p", "Go to /owner/no-such-page now")])).toEqual(["guide:fake | path | /owner/no-such-page"]);
      expect(ruleA([fake("p", "Go to /owner now")])).toEqual([]);
      expect(ruleAHrefs(["/me/card", "/me/nope"])).toEqual(["help-href | /me/nope"]);
    });
    it("b: a retired room name is flagged, a phase word is not", () => {
      expect(ruleB([fake("p", "Open the Tee sheet and press Play.")])).toEqual(["guide:fake | Tee sheet -> Tee times & draw"]);
      expect(ruleB([fake("p", "Open Tee times & draw and press Play.")])).toEqual([]);
    });
    it("c: a variant replacing a part the guide lacks, or reusing a part's number", () => {
      const sec = { id: "x", part: "Part 1", title: "t", blocks: [{ kind: "p" as const, text: "t" }] };
      expect(ruleC([{ screen: "money", replaces: ["nope"], sections: [sec] }], GUIDE_STEPS)).toHaveLength(1);
      expect(ruleC([{ screen: "money", replaces: [], sections: [sec] }], GUIDE_STEPS)).toHaveLength(1);
      expect(ruleC([{ screen: "money", replaces: [GUIDE_STEPS[0].id], sections: [sec] }], GUIDE_STEPS)).toEqual([]);
    });
  });

  it("reads the vocabulary from the nav and the room-names table, not from a copy", () => {
    const v = roomVocabulary();
    for (const n of Object.values(REDESIGN_ROOM_NAMES)) expect(v.has(n), n).toBe(true);
    expect(retiredRoomNames().map((r) => r.name)).toEqual(expect.arrayContaining(["Tournament details", "Prizes & payouts", "Tee sheet"]));
    // The routes the rule resolves against exist as pages: a control for `routeExists` itself.
    expect(routeExists("/dashboard")).toBe(true);
    expect(routeExists("/no/such/route")).toBe(false);
    expect(readSource("src/lib/room-names.ts")).toContain("REDESIGN_ROOM_NAMES");
  });
});
