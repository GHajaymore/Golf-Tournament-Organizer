import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { PrintPages } from "@/components/print/PrintPages";
import { parseTeeSheet, undrawnOn } from "../domain/tee-sheet";
import { printKit, type KitDoc } from "../services/print-kit";

/**
 * A DRAFT WITH AN EMPTY GROUP PRINTS, AND THE EMPTY GROUP IS NOT ON THE PAPER (M1, 28 Dec 2026; the brief's section 8, item 9:
 * "skipped and counted, never refused").
 *
 * Six entered players. Group 1 at 8:00 holds Ann, Bea and Col, Group 2 at 8:10 holds nobody, Group 3 at 8:20 holds Dev and Eve,
 * and Fay has no group: 3 + 2 = 5 on paper, 6 - 5 = 1 to count. Every figure below is one of those.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-draft-prints-round-its-empty-group.audit.test.ts
 */

const prisma = new PrismaClient();
const MARK = "zz-draft-print";
const ORIGIN = "https://tourneyhq.example";
const NAMES = ["Ann", "Bea", "Col", "Dev", "Eve", "Fay"];

let eventId = "";
const ids: Record<string, string> = {};
const round: Record<string, string> = {};

const named = (who: string) => `${MARK} ${who}`;
const sheetOf = (groups: string[][]) =>
  JSON.stringify({
    savedAt: "2026-12-28T07:00:00.000Z",
    startType: "tee",
    groups: groups.map((who, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${i}0 AM`, playerIds: who.map((x) => ids[x]) })),
    byHand: [],
  });
const HOLED = [["Ann", "Bea", "Col"], [], ["Dev", "Eve"]];

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${MARK} club`, kind: "club", country: "GB" } });
  const event = await prisma.event.create({
    data: { organizationId: org.id, name: `${MARK} medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${process.pid}`, playerAccess: "both" },
  });
  eventId = event.id;
  for (const [i, who] of NAMES.entries()) {
    ids[who] = (await prisma.player.create({ data: { eventId, name: named(who), email: `${MARK}.${who.toLowerCase()}@example.invalid`, handicap: 6 + i, seed: i + 1, status: "confirmed" } })).id;
  }
  let position = 0;
  const make = async (key: string, groups: string[][], over: Record<string, unknown> = {}) => {
    const stage = await prisma.stage.create({
      data: { eventId, position: position++, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", teeSheet: sheetOf(groups), teeSheetPublished: false, ...over } as never,
    });
    round[key] = stage.id;
    return stage.id;
  };
  await make("draft", HOLED);
  // The control: the same five, with no empty group between them.
  await make("whole", [HOLED[0], HOLED[2]]);
  await make("shown", HOLED, { teeSheetPublished: true });
  await make("bare", [[], []]);
  const pairs = await make("pairs", [["Ann", "Bea"], [], ["Col", "Dev"]], { format: "Four-Ball" });
  for (const [i, side] of [["Ann", "Bea"], ["Col", "Dev"]].entries()) {
    const team = await prisma.team.create({ data: { eventId, stageId: pairs, name: `${MARK} pair ${i + 1}`, seed: i + 1 } });
    await prisma.teamMember.createMany({ data: side.map((who, at) => ({ teamId: team.id, playerId: ids[who], position: at })) });
  }
  const singles = await make("matches", [["Ann", "Bea"], []], { format: "Match Play", type: "Single Match Stage" });
  const carrier = await prisma.group.create({ data: { eventId, stageId: singles, isCarrier: true, name: `${MARK} matches`, position: 50 } });
  for (const [i, [a, b]] of [["Ann", "Bea"], ["Dev", "Eve"]].entries()) {
    await prisma.match.create({ data: { eventId, stageId: singles, groupId: carrier.id, round: i + 1, playerAId: ids[a], playerBId: ids[b] } });
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const kitOf = (key: string, over: { cardsBy?: "group"; signsBy?: "group" } = {}) => printKit(eventId, { stageId: round[key], origin: ORIGIN, ...over });
const docOf = (docs: KitDoc[], kind: KitDoc["kind"]) => docs.find((d) => d.kind === kind)!;
/** Who is on each scorecard, and the time on it. */
const cardsOf = (docs: KitDoc[]) => docOf(docs, "cards").pages.flatMap((p) => (p.doc === "cards" ? [`${p.group.time}: ${p.group.players.map((x) => x.name.replace(`${MARK} `, "")).join(", ")}`] : []));

describe("a draft with an empty group", () => {
  it("prints a scorecard for each of the five in a group, at their own group's time, and is not refused", async () => {
    const kit = await kitOf("draft");
    expect(kit.sheet).toBe("draft");
    expect(docOf(kit.docs, "cards").unavailable).toBe("");
    expect(cardsOf(kit.docs)).toEqual(["8:00 AM: Ann", "8:00 AM: Bea", "8:00 AM: Col", "8:20 AM: Dev", "8:20 AM: Eve"]);
  });
  it("prints a group card for each of the two groups with players, and none for the empty one", async () => {
    const kit = await kitOf("draft", { cardsBy: "group" });
    expect(cardsOf(kit.docs)).toEqual(["8:00 AM: Ann, Bea, Col", "8:20 AM: Dev, Eve"]);
    expect(docOf(kit.docs, "cards").pages.map((p) => p.label)).toEqual(["Group 1 — group card", "Group 3 — group card"]);
  });
  it("puts five cards on the paper and the empty group's name nowhere on it", async () => {
    for (const [cardsBy, cards] of [[undefined, 5], ["group", 2]] as const) {
      const kit = await kitOf("draft", { cardsBy });
      const html = renderToStaticMarkup(createElement(PrintPages, { kit, chosen: new Set(kit.sheets.map((s) => s.key)), paper: "a4" }));
      expect(html.split('data-doc="cards"').length - 1).toBe(cards);
      expect(html).toContain(named("Eve"));
      expect(html).not.toContain("Group 2");
    }
  });
  it("counts who is left off: six in the field, five on paper, so Fay", async () => {
    const kit = await kitOf("draft");
    const stored = parseTeeSheet((await prisma.stage.findUniqueOrThrow({ where: { id: round.draft } })).teeSheet)!;
    expect(stored.groups.map((g) => g.playerIds.length), "CONTROL: the draft is stored with its empty group").toEqual([3, 0, 2]);
    expect(undrawnOn(stored, Object.values(ids))).toEqual([ids.Fay]);
    expect(cardsOf(kit.docs).length + 1).toBe(NAMES.length);
  });
  it("is told what any draft is told, no more: every document answers as it does for the same five with no empty group", async () => {
    const [holed, whole] = [await kitOf("draft"), await kitOf("whole")];
    expect(holed.docs.map((d) => `${d.kind}: ${d.unavailable}, ${d.pages.length}`)).toEqual(whole.docs.map((d) => `${d.kind}: ${d.unavailable}, ${d.pages.length}`));
    expect(docOf(holed.docs, "start").unavailable, "CONTROL: a draft's starting sheet waits to be published").toContain("Publish");
  });
  it("in pairs, a card for each side and none for the empty group", async () => {
    const kit = await kitOf("pairs");
    expect(docOf(kit.docs, "cards").unavailable).toBe("");
    expect(cardsOf(kit.docs)).toEqual(["8:00 AM: Ann, Bea", "8:20 AM: Col, Dev"]);
  });
  it("in matches, a slip for each match; the one whose players have no group has no time on it, never the empty group's", async () => {
    const slips = docOf((await kitOf("matches")).docs, "slips");
    expect(slips.unavailable).toBe("");
    expect(slips.pages.flatMap((p) => (p.doc === "slips" ? [`${p.slip.time}|${p.slip.start}`] : []))).toEqual(["8:00 AM|1st tee", "|"]);
  });
  it("with nobody in any group there is nothing to print, and nothing falls over", async () => {
    for (const cardsBy of [undefined, "group"] as const) expect(cardsOf((await kitOf("bare", { cardsBy })).docs)).toEqual([]);
  });
});

describe("a sheet players can see, with a group everybody has left", () => {
  it("has a sign for each of the two groups with players and five names on the starting sheet, with no line for the empty one", async () => {
    const kit = await kitOf("shown", { signsBy: "group" });
    expect(kit.sheet).toBe("published");
    const signs = docOf(kit.docs, "signs").pages.flatMap((p) => (p.doc === "signs" ? [`${p.sign.groupName}: ${p.sign.players.length}`] : []));
    expect(signs).toEqual(["Group 1: 3", "Group 3: 2"]);
    const rows = docOf(kit.docs, "start").pages.flatMap((p) => (p.doc === "start" ? p.start.rows : []));
    expect(rows.map((r) => `${r.time} ${r.group} ${r.name.replace(`${MARK} `, "")}`)).toEqual(["8:00 AM Group 1 Ann", "8:00 AM Group 1 Bea", "8:00 AM Group 1 Col", "8:20 AM Group 3 Dev", "8:20 AM Group 3 Eve"]);
  });
});
