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
import { importCsvSignups } from "@/app/actions/tournament";
import { wordsOnThePage } from "./drawn-words";
import { MARK, asTheSecretary, at, cleanup, club, csv, provedAs, secretary, type Club } from "./entries-doors-fixtures";

/**
 * A NAME THAT IS IN TWICE IS SAID ON ENTRIES (QA, 30 Dec 2026), on real rows.
 *
 * A list of names with no emails is imported and the entry link sent round. Somebody on the list enters by the link, or in one tap, with
 * their own email: they are let in as anybody is, and told what anybody is told. The secretary reads beside the name that it is there
 * already, as she does beside a guest waiting for approval. Names are one name as everywhere (`personKey`).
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

/** Entries as the secretary opens it: of each entry, its status and the name its row says it shares, or "". */
async function entries(c: Club): Promise<Array<[name: string, status: string, sharedWith: string]>> {
  await asTheSecretary(jar, organizerId, c.eventId);
  type Part = ReactElement<Record<string, unknown>>;
  const parts = (node: unknown): Part[] =>
    Array.isArray(node) ? node.flatMap(parts) : !isValidElement(node) ? [] : [node as Part, ...parts((node.props as { children?: unknown }).children)];
  const screen = parts(await RegistrationPage()).find((p) => Array.isArray(p.props.confirmed) && Array.isArray(p.props.pendingEntries));
  if (!screen) throw new Error("STAGING: Entries draws no list of the field");
  const drawn = renderToStaticMarkup(screen)
    .split("<tr")
    .slice(1)
    .map((row) => row.split("</tr>")[0]);
  const field = await prisma.player.findMany({ where: { eventId: c.eventId, status: { not: "withdrawn" } }, orderBy: { seed: "asc" }, select: { name: true, status: true } });
  return field.map((p) => {
    const row = drawn.find((r) => wordsOnThePage(`<i${r}`).replace(/Same name as .*? field\./, "").includes(p.name));
    if (!row) throw new Error(`STAGING: Entries draws no row for ${p.name}`);
    return [p.name, p.status, wordsOnThePage(`<i${row}`).match(/Same name as (.*?), already in the field\./)?.[1] ?? ""];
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
