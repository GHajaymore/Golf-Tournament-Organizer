import type { GuideBlock, GuideSection } from "./guide-steps";

/**
 * SEARCH OVER THE ORGANIZER'S GUIDE (Ajay, 2026-10-10).
 *
 * The guide is ten parts and several thousand words, read in the order an
 * organizer does things — which is the wrong order for somebody who has one
 * question on the morning of the event. Ajay chose this, and a written Help
 * page for players, over an AI help bot: it runs in the browser on text the
 * guide already holds, costs nothing, and cannot answer with something the
 * guide does not say.
 *
 * One entry per thing a reader could be looking for — a step, a tip, a table
 * row, a recipe, an FAQ answer — under the nearest heading above it, with the
 * anchor to jump to. Plain substring matching on every word of the query:
 * a secretary types "cut" or "waiting list", not a sentence.
 */

export interface GuideEntry {
  /** Where the result jumps: the heading's anchor, or the section's. */
  anchor: string;
  /** "Part 4 · Draw the field" */
  section: string;
  /** The heading it sits under, or "" at the top of a part. */
  heading: string;
  /** The text itself, with the guide's [[button]] and **bold** marks removed. */
  text: string;
  /** What a long item says first, in a line a result can show: the whole text when it is short. */
  summary: string;
}

/** The guide's marks, as plain words. */
export function plainGuideText(s: string): string {
  return s.replace(/\[\[(.+?)\]\]/g, "$1").replace(/\*\*(.+?)\*\*/g, "$1");
}

/** The anchor a heading block is given on the page — one rule, read by both. */
export function headingAnchor(sectionId: string, blockIndex: number): string {
  return `${sectionId}-${blockIndex}`;
}

/** The longest line a result shows, and where a long item is cut. */
const SUMMARY_MAX = 150;

/** The first sentence of an item, cut on a word if it is still long. Short items are their own summary. */
export function summaryOf(text: string): string {
  const t = text.trim();
  if (t.length <= SUMMARY_MAX) return t;
  const first = t.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? t;
  if (first.length <= SUMMARY_MAX) return first;
  const cut = first.slice(0, SUMMARY_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40))}…`;
}

function textsOf(b: GuideBlock): string[] {
  switch (b.kind) {
    case "p":
    case "tip":
    case "warn":
    case "where":
      return [b.text];
    case "h":
      return [];
    case "steps":
    case "list":
      return b.items;
    case "table":
      return b.rows.map((r) => r.join(" — "));
    case "recipes":
      return b.items.map((r) => `${r.title}: ${r.for} ${r.steps.join(" ")}`);
    case "faq":
      return b.items.map((f) => `${f.q} ${f.a}`);
  }
}

export function guideIndex(sections: readonly GuideSection[]): GuideEntry[] {
  const out: GuideEntry[] = [];
  for (const s of sections) {
    const section = `${s.part} · ${s.title}`;
    let heading = "";
    let anchor = s.id;
    // The part's own title is findable too ("On the day", "Words you will meet"), landing at the top of the part.
    out.push({ anchor, section, heading: "", text: s.title, summary: s.title });
    s.blocks.forEach((b, i) => {
      if (b.kind === "h") {
        heading = b.text;
        anchor = headingAnchor(s.id, i);
        // The heading itself is findable: "Flights", "Prizes".
        out.push({ anchor, section, heading, text: b.text, summary: b.text });
        return;
      }
      for (const t of textsOf(b)) {
        const text = plainGuideText(t);
        out.push({ anchor, section, heading, text, summary: summaryOf(text) });
      }
    });
  }
  return out;
}

/**
 * THE SAME THING BY ANOTHER NAME. A literal search fails on the first word the
 * guide happens to spell differently: the guide writes "Waitlist" and the
 * app's own screens say "waiting list", so the obvious query found nothing —
 * caught by this file's test the day it was written. Each pair is tried both
 * ways. Kept short and literal on purpose: every entry is a phrase a secretary
 * really types for a word the guide really uses.
 */
const SAME: readonly (readonly [string, string])[] = [
  ["waiting list", "waitlist"],
  ["tee times", "tee sheet"],
  ["tee time", "tee sheet"],
  ["sign off", "approve"],
  ["scorecard", "card"],
  ["payout", "prizes"],
  ["play-off", "tie"],
  ["playoff", "tie"],
  // Another word for the same thing (help audit, 8 Dec 2026): a secretary types what the club says.
  ["qualify", "cut"],
  ["division", "flight"],
  ["pull out", "withdraw"],
  ["drop out", "withdraw"],
  ["offline", "no signal"],
  ["dead phone", "battery"],
  ["rain", "suspend"],
  ["mistake", "wrong"],

  ["ranking", "leaderboard"],
  ["side game", "pot"],
  ["tee times", "draw"],
  ["pairings", "groups"],
  ["no show", "no-show"],
];

/** The query, and the query with each known phrase swapped for its twin. */
function variants(query: string): string[][] {
  const q = query.toLowerCase().replace(/\s+/g, " ").trim();
  const all = new Set([q]);
  for (const [a, b] of SAME) {
    if (q.includes(a)) all.add(q.replace(a, b));
    else if (q.includes(b)) all.add(q.replace(b, a));
  }
  return [...all].map((v) => v.split(" ").filter(Boolean));
}

/**
 * Entries holding every word of the query, headings first, at most `limit`.
 * Nothing for a query under two characters — one letter matches everything.
 */
export function searchGuide(index: readonly GuideEntry[], query: string, limit = 12): GuideEntry[] {
  const ways = variants(query);
  const wanted = ways[0];
  if (wanted.join("").length < 2) return [];
  // A word matches where a word of the guide STARTS with it: "draw" is not found inside "withdrawals".
  const has = (hay: string, w: string) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(hay);
  const all = (hay: string) => ways.some((words) => words.every((w) => has(hay, w)));
  const phrase = (hay: string) => ways.some((words) => has(hay, words.join(" ")));
  const hits = index.filter((e) => all(`${e.heading} ${e.text}`.toLowerCase()));
  const inHeading = (e: GuideEntry) => all(e.heading.toLowerCase());
  const inText = (e: GuideEntry) => all(e.text.toLowerCase());
  // Best first: the whole phrase in a heading, then in an item, then every word in a heading, then the rest.
  const tier = (e: GuideEntry) =>
    phrase(e.heading.toLowerCase()) ? 0 : phrase(e.text.toLowerCase()) ? 1 : inHeading(e) ? 2 : 3;
  const ranked = hits
    .map((e, i) => ({ e, i }))
    // Among equals the SHORTER item first: a one-line answer beats a long paragraph that mentions the word in passing.
    .sort((a, b) => tier(a.e) - tier(b.e) || a.e.text.length - b.e.text.length || a.i - b.i)
    .map((x) => x.e);
  // One result per place: three steps under one heading are one destination. The one shown is the item that holds
  // the words itself (the answer), not the bare heading line, so its snippet reads as the answer.
  const best = new Map<string, GuideEntry>();
  for (const e of ranked) {
    const have = best.get(e.anchor);
    if (!have) best.set(e.anchor, e);
    else if (!inText(have) && inText(e)) best.set(e.anchor, e);
    else if (have.text === have.heading && inText(e) && e.text !== e.heading) best.set(e.anchor, e);
  }
  return [...best.values()].slice(0, limit);
}

/**
 * WHAT A RESULT SHOWS UNDER ITS TITLE: the sentence of the item that holds the query, so a hit in a long item reads as
 * the answer and not as the first words of a paragraph. Falls back to the item's first-sentence summary.
 */
export function snippetFor(entry: GuideEntry, query: string): string {
  if (entry.text.length <= SUMMARY_MAX) return entry.text;
  const words = variants(query)[0];
  const sentences = entry.text.split(/(?<=[.!?])\s+/);
  const hit = sentences.find((s) => words.length > 0 && words.every((w) => s.toLowerCase().includes(w)));
  return hit ? summaryOf(hit) : entry.summary;
}
