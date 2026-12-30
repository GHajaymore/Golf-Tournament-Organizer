import { randomBytes } from "node:crypto";
import { expect } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createSession, setActiveEvent } from "@/lib/auth";

/**
 * THE CLUBS, PEOPLE AND FIELDS OF THE ENTRIES-DOORS CASES (22 Dec 2026), shared by the four `entries-doors-*.audit.test.ts`
 * files. Everybody is invented, every row carries the mark, every address is `@example.invalid`, and `cleanup` takes all of it
 * away again (each file calls it in a `finally`). The cookie jar is each test file's own, because `next/headers` is mocked there.
 */

export const MARK = "zz-entry-doors";
export const RUN = randomBytes(4).toString("hex");
export const at = (who: string) => `${MARK}-${who}-${RUN}@example.invalid`;

export const TOM = `${MARK} Tom Hale`;
export const PAT = `${MARK} Pat Hale`;
export const JOSE_ACCENTED = `${MARK} José Núñez`;
export const JOSE_PLAIN = `${MARK} Jose Nunez`;

export async function cleanup(db: PrismaClient) {
  await db.rateLimitHit.deleteMany({ where: { key: { contains: MARK } } });
  const clubs = await db.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } });
  const ids = clubs.map((c) => c.id);
  await db.event.deleteMany({ where: { organizationId: { in: ids } } });
  await db.member.deleteMany({ where: { organizationId: { in: ids } } });
  await db.organizationMember.deleteMany({ where: { organizationId: { in: ids } } });
  await db.organization.deleteMany({ where: { id: { in: ids } } });
  await db.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

/** The club secretary every case signs in as: one user, made an owner of each club as it is made. */
export async function secretary(db: PrismaClient): Promise<string> {
  const user = await db.user.create({
    data: { email: at("secretary"), name: `${MARK} Secretary`, password: "x", emailVerifiedAt: new Date() },
    select: { id: true },
  });
  return user.id;
}

export interface Club {
  orgId: string;
  eventId: string;
  token: string;
}

/** A club of its own for every case, with one draft stroke tournament (its entry link open) and the field limit given. */
export async function club(db: PrismaClient, organizerId: string, label: string, limit = 40): Promise<Club> {
  const org = await db.organization.create({ data: { name: `${MARK} ${label} ${RUN}`, kind: "club" }, select: { id: true } });
  await db.organizationMember.create({ data: { organizationId: org.id, userId: organizerId, role: "owner" } });
  const token = randomBytes(6).toString("hex");
  const ev = await db.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} ${label} medal`,
      status: "draft",
      shape: "single",
      format: "stroke",
      formationRule: "balanced",
      dates: "",
      course: `${MARK} Course`,
      city: `${MARK} Town`,
      address: "",
      regDeadline: "",
      capacity: limit,
      registrationOpen: true,
      registrationApproval: "auto",
      registrationToken: token,
      shareToken: randomBytes(10).toString("hex"),
    },
    select: { id: true },
  });
  return { orgId: org.id, eventId: ev.id, token };
}

/** The secretary, signed in, with this tournament open. */
export async function asTheSecretary(jar: Map<string, string>, organizerId: string, eventId: string) {
  jar.clear();
  expect(await createSession(organizerId), "the secretary could not be signed in").toBe(true);
  await setActiveEvent(eventId);
}

/** Somebody who has proved their own address, signed in as it: the proof the entry link asks for. */
export async function provedAs(db: PrismaClient, jar: Map<string, string>, email: string, name: string) {
  jar.clear();
  const user = await db.user.upsert({
    where: { email },
    update: { emailVerifiedAt: new Date() },
    create: { email, name, password: "x", emailVerifiedAt: new Date() },
    select: { id: true },
  });
  expect(await createSession(user.id), "the entrant could not be signed in").toBe(true);
}

export interface Held {
  name: string;
  email?: string;
  memberNumber?: string;
  ghin?: string;
  handicap: number;
}

export async function hold(db: PrismaClient, c: Club, m: Held): Promise<string> {
  const row = await db.member.create({
    data: {
      organizationId: c.orgId,
      name: m.name,
      email: m.email ?? "",
      memberNumber: m.memberNumber ?? "",
      ghin: m.ghin ?? "",
      handicap: m.handicap,
      handicapType: "18",
      handicapSource: "manual",
    },
    select: { id: true },
  });
  return row.id;
}

const MEMBER_SEEN = { name: true, email: true, phone: true, ghin: true, memberNumber: true, handicap: true, preferredTee: true, smsOptIn: true } as const;
export const member = (db: PrismaClient, id: string) => db.member.findUniqueOrThrow({ where: { id }, select: MEMBER_SEEN });
export const membersNamed = (db: PrismaClient, c: Club, name: string) =>
  db.member.count({ where: { organizationId: c.orgId, name: { equals: name, mode: "insensitive" } } });
export const entriesOf = (db: PrismaClient, c: Club) =>
  db.player.findMany({ where: { eventId: c.eventId }, orderBy: { seed: "asc" }, select: { name: true, memberId: true, status: true } });

/** A father and a son of one name: two members, two numbers, two handicap IDs, no email on either. */
export const FATHER: Held = { name: TOM, memberNumber: "101", ghin: "7001", handicap: 12.4 };
export const SON: Held = { name: TOM, memberNumber: "102", ghin: "7002", handicap: 20.1 };

/** Where which member comes first might decide the outcome, a case is played with the two made in each order. */
export type Order = "father made first" | "son made first";
export const ORDERS: Order[] = ["father made first", "son made first"];

export interface Toms extends Club {
  father: string;
  son: string;
  order: Order;
  /** Which Tom was made first in this club, as its rows say. */
  firstFound: "the father" | "the son" | "neither";
}

/**
 * Which of the two the club's rows say was made first. ORDERED, because with no order asked the database gives whichever it likes: on a
 * machine that gave the son first in both clubs, a row was red for that alone. It proves the two were MADE in each order, and no more.
 * The doors read the members with no order either; that the order handed to them changes nothing is `whoIsEntering`'s own row
 * (`entry-member.test.ts`, each list both ways round).
 */
async function firstOfTheName(db: PrismaClient, c: Club, f: string, s: string): Promise<Toms["firstFound"]> {
  const first = await db.member.findFirst({ where: { organizationId: c.orgId, name: { equals: TOM, mode: "insensitive" } }, orderBy: { createdAt: "asc" }, select: { id: true } });
  return first?.id === f ? "the father" : first?.id === s ? "the son" : "neither";
}

export async function twoToms(db: PrismaClient, organizerId: string, order: Order, label: string, father: Held = FATHER, son: Held = SON): Promise<Toms> {
  const c = await club(db, organizerId, `${label} ${order}`);
  let f = "";
  let s = "";
  if (order === "father made first") {
    f = await hold(db, c, father);
    s = await hold(db, c, son);
  } else {
    s = await hold(db, c, son);
    f = await hold(db, c, father);
  }
  return { ...c, father: f, son: s, order, firstFound: await firstOfTheName(db, c, f, s) };
}

/**
 * THE TWO ORDERS WERE BOTH REACHED (Golf, 22 Dec): a row played in two clubs proves the rule only if the father was made first in one
 * and the son first in the other. Otherwise the row is not green, whatever it found: it says so.
 */
export function bothOrdersReached(played: Toms[]): string[] {
  const firsts = new Set(played.map((t) => t.firstFound));
  return firsts.has("the father") && firsts.has("the son")
    ? []
    : [`both orders not reached: made ${played.map((t) => `${t.firstFound} first (${t.order})`).join(" and ")}`];
}

/** Which of the two an entry is filed under, in words. */
export const filedUnder = (t: Toms, memberId: string | null | undefined) =>
  memberId === t.father ? "the father" : memberId === t.son ? "the son" : memberId ? "a third record" : "no member";

export const csv = (...lines: string[]) => lines.join("\n");

/** A tournament's field as given: [who, status], in the order they entered, each with an address of their own. */
export async function seatField(db: PrismaClient, c: Club, label: string, entries: Array<[key: string, status: string]>): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  for (const [i, [key, status]] of entries.entries()) {
    const p = await db.player.create({
      data: { eventId: c.eventId, name: `${MARK} ${key}`, email: at(`${label}-${key}`.replace(/\s+/g, "-")), handicap: 10, seed: i + 1, status },
      select: { id: true },
    });
    ids[key] = p.id;
  }
  return ids;
}

export const confirmedIn = (db: PrismaClient, c: Club) => db.player.count({ where: { eventId: c.eventId, status: "confirmed" } });
export const statusOf = async (db: PrismaClient, id: string) =>
  (await db.player.findUnique({ where: { id }, select: { status: true } }))?.status ?? "gone";
