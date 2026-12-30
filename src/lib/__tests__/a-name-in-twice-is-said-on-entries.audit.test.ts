import "dotenv/config";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/registration",
  useSearchParams: () => new URLSearchParams(),
  redirect: (to: string) => {
    throw new Error(`redirected to ${to}`);
  },
}));

import RegistrationPage from "@/app/(app)/registration/page";
import { enterThisTournament } from "@/app/actions/enter";
import { registerForEvent } from "@/app/actions/register";
import { addMembersToEvent } from "@/app/actions/roster";
import { importCsvSignups } from "@/app/actions/tournament";
import { wordsOnThePage } from "./drawn-words";
import { MARK, TOM, asTheSecretary, at, cleanup, club, csv, hold, provedAs, secretary, type Club } from "./entries-doors-fixtures";

/**
 * A NAME THAT IS IN TWICE IS SAID ON ENTRIES (QA, 30 Dec 2026), on real rows.
 *
 * A list of names with no emails is imported and the entry link sent round. Somebody on the list enters by the link, or in one tap, with
 * their own email: they are let in as anybody is, and told what anybody is told. The secretary reads beside the name that it is there
 * already, as she does beside a guest waiting for approval. Names are one name as everywhere (`personKey`). So it is for two of one name
 * who are in from her own lists and ticks, where the app lets both in.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-name-in-twice-is-said-on-entries.audit.test.ts
 */

const prisma = new PrismaClient();
const ANN = `${MARK} Ann Hale`;
const BO = `${MARK} Bo Reid`;
/** Her own way of writing it. */
const ANN_TURNED = `Hale, ${MARK} Ann`;
const CY = `${MARK} Cy Marsh`;
let organizerId = "";
beforeAll(async () => {
  await cleanup(prisma);
  organizerId = await secretary(prisma);
});
afterAll(async () => {
  try {
    await cleanup(prisma);
  } finally {
    await prisma.$disconnect();
  }
});

/** A tournament with its entry link open and these names on its list, none with an email. */
async function withList(label: string, names: string[], limit = 40): Promise<Club> {
  const c = await club(prisma, organizerId, `twice ${label}`, limit);
  await asTheSecretary(jar, organizerId, c.eventId);
  const r = await importCsvSignups(csv("name,handicap", ...names.map((n) => `${n},12.4`)));
  expect(r, "the list was not entered").toMatchObject({ imported: names.length });
  return c;
}
let people = 0;
/** Somebody enters by the link with an address of their own. */
async function byTheLink(c: Club, name: string) {
  const email = at(`twice-${(people += 1)}`);
  await provedAs(prisma, jar, email, name);
  return registerForEvent(c.token, { name, email, handicap: "12.4", handicapType: "18", phone: "" });
}

/** The rows of Entries as the secretary opens it: the field, the waiting list and those waiting for approval. */
async function rowsDrawn(c: Club): Promise<string[]> {
  await asTheSecretary(jar, organizerId, c.eventId);
  type Part = ReactElement<Record<string, unknown>>;
  const parts = (node: unknown): Part[] =>
    Array.isArray(node) ? node.flatMap(parts) : !isValidElement(node) ? [] : [node as Part, ...parts((node.props as { children?: unknown }).children)];
  const screen = parts(await RegistrationPage()).find((p) => Array.isArray(p.props.confirmed) && Array.isArray(p.props.pendingEntries));
  if (!screen) throw new Error("STAGING: Entries draws no list of the field");
  return renderToStaticMarkup(screen)
    .split("<tr")
    .slice(1)
    .map((row) => wordsOnThePage(`<i${row.split("</tr>")[0]}`));
}
/** The name a row says it shares, or "". */
const sharedWith = (row: string) => row.match(/Same name as (.*?), already in the field\./)?.[1] ?? "";
const itself = (row: string) => row.replace(/Same name as .*? field\./, "");

/** Of each entry: its status, and the name its row says it shares, or "". */
async function entries(c: Club): Promise<Array<[name: string, status: string, sharedWith: string]>> {
  const drawn = await rowsDrawn(c);
  const field = await prisma.player.findMany({ where: { eventId: c.eventId, status: { not: "withdrawn" } }, orderBy: { seed: "asc" }, select: { name: true, status: true } });
  return field.map((p) => {
    const row = drawn.find((r) => itself(r).includes(p.name));
    if (!row) throw new Error(`STAGING: Entries draws no row for ${p.name}`);
    return [p.name, p.status, sharedWith(row)];
  });
}

describe("a name on the list, entered again by its owner", () => {
  it("by the link: let in, and told what a new name is told; Entries says it beside both", async () => {
    const c = await withList("link", [ANN, BO]);
    const hers = await byTheLink(c, ANN_TURNED);
    expect(hers).toMatchObject({ ok: true });
    expect(hers, "she is told more or less than anybody is").toEqual(await byTheLink(c, CY));
    expect(await entries(c)).toEqual([
      [ANN, "confirmed", ANN_TURNED],
      [BO, "confirmed", ""],
      [ANN_TURNED, "confirmed", ANN],
      [CY, "confirmed", ""],
    ]);
  });

  it("in one tap from Events: the same", async () => {
    const c = await withList("one tap", [ANN, BO]);
    const tap = async (name: string) => {
      const email = at(`twice-${(people += 1)}`);
      await provedAs(prisma, jar, email, name);
      const user = await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
      await prisma.organizationMember.create({ data: { organizationId: c.orgId, userId: user.id, role: "player" } });
      return enterThisTournament(c.eventId);
    };
    const hers = await tap(ANN_TURNED);
    expect(hers).toMatchObject({ ok: true });
    expect(hers).toEqual(await tap(CY));
    expect(await entries(c)).toEqual([
      [ANN, "confirmed", ANN_TURNED],
      [BO, "confirmed", ""],
      [ANN_TURNED, "confirmed", ANN],
      [CY, "confirmed", ""],
    ]);
  });

  it("onto the waiting list of a full field: said beside both", async () => {
    const c = await withList("full", [ANN], 1);
    expect(await byTheLink(c, ANN_TURNED)).toMatchObject({ ok: true });
    expect(await entries(c)).toEqual([
      [ANN, "confirmed", ANN_TURNED],
      [ANN_TURNED, "waitlisted", ANN],
    ]);
  });

  it("where the committee approves entries: said beside the one waiting, before she approves it, and not beside the one who is in", async () => {
    const c = await withList("approval", [ANN]);
    await prisma.event.update({ where: { id: c.eventId }, data: { registrationApproval: "approve" } });
    expect(await byTheLink(c, ANN_TURNED)).toMatchObject({ ok: true });
    expect(await entries(c)).toEqual([
      [ANN, "confirmed", ""],
      [ANN_TURNED, "pending", ANN],
    ]);
  });

  it("control: the one on the list has withdrawn, and nothing is said", async () => {
    const c = await withList("withdrawn", [ANN, BO]);
    await prisma.player.updateMany({ where: { eventId: c.eventId, name: ANN }, data: { status: "withdrawn" } });
    expect(await byTheLink(c, ANN_TURNED)).toMatchObject({ ok: true });
    expect(await entries(c)).toEqual([
      [BO, "confirmed", ""],
      [ANN_TURNED, "confirmed", ""],
    ]);
  });
});

describe("two of one name, in from the secretary's own lists and ticks: Entries says it beside every one of them", () => {
  type Line = [handicap: string, id: string, no: string];
  /** An organizer's own list, with Bo on it, who shares a name with nobody. */
  const send = async (...lines: Line[]) => {
    const r = await importCsvSignups(csv("name,handicap,handicap id,member number", ...lines.map((l) => [TOM, ...l].join(",")), `${BO},9,,`));
    expect(r.error).toBeUndefined();
  };
  const start = async (label: string) => {
    const c = await club(prisma, organizerId, `twice ${label}`, 40);
    await asTheSecretary(jar, organizerId, c.eventId);
    return c;
  };
  /** The handicap IDs in the field of that name, and what each of its rows on Entries says, and Bo's. */
  async function said(c: Club) {
    const inField = await prisma.player.findMany({ where: { eventId: c.eventId, name: TOM, status: "confirmed" }, select: { ghin: true } });
    const rows = await rowsDrawn(c);
    const of = (name: string) => rows.filter((r) => itself(r).includes(name)).map(sharedWith);
    return { ids: inField.map((p) => p.ghin).sort(), tom: of(TOM), bo: of(BO) };
  }

  it("a father in by his name alone, then a line with no handicap and the son's own handicap ID: 2 in", async () => {
    const c = await start("father and son");
    await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 });
    await send(["12.4", "", ""]);
    expect((await said(c)).ids, "STAGING: the father is not in by his name alone").toEqual([""]);
    await hold(prisma, c, { name: TOM, ghin: "7002", handicap: 20.1 });
    await send(["", "7002", ""]);
    expect(await said(c)).toEqual({ ids: ["", "7002"], tom: [TOM, TOM], bo: [""] });
  });

  it("the son twice on one list, once with his handicap ID and member number and once with the number alone", async () => {
    const c = await start("one list");
    await hold(prisma, c, { name: TOM, ghin: "7001", memberNumber: "101", handicap: 12.4 });
    await send(["20.1", "", ""]);
    await hold(prisma, c, { name: TOM, ghin: "7002", memberNumber: "205", handicap: 20.1 });
    await send(["12.4", "7001", "101"], ["20.1", "7002", "205"], ["20.1", "", "205"]);
    expect(await said(c)).toEqual({ ids: ["", "", "7001"], tom: [TOM, TOM, TOM], bo: [""] });
  });

  it("two members with one name and one handicap ID, ticked in one press: 2 in", async () => {
    const c = await start("one press");
    await send();
    const both = [await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 }), await hold(prisma, c, { name: TOM, ghin: "7001", handicap: 12.4 })];
    expect(await addMembersToEvent(both)).toMatchObject({ ok: true, added: 2 });
    expect(await said(c)).toEqual({ ids: ["7001", "7001"], tom: [TOM, TOM], bo: [""] });
  });
});
