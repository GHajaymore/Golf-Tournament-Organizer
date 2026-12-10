import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { createHmac } from "node:crypto";
import { MARK } from "./fixture.mjs";
import { signedInNow } from "../scripts/session-cookie.mjs";

/**
 * THE PEOPLE AND THE CLUB THE UI SIGN'S PICTURES ARE TAKEN AS (PR 1652).
 *
 * A club with one CASUAL round and no tournament: `clubEventsFor` leaves a casual round
 * (`shape: "match"`) out of the list, so My events is in its empty state, while the person still
 * belongs to an event — which is what puts the Messages button in the player header and lets the
 * club's own ground (`Organization.themeAppearance`, light or dark) paint the player shell, the way
 * the app does it. Two people, both invented:
 *
 *   - a member who plays (a player; Messages in the header),
 *   - the club's owner who also plays (Messages AND the organizer button in the header: the worst
 *     case for the header's wrap at 320px).
 *
 * Rows carry the run's mark and are removed by `teardownUi1652`; the shared fixture's teardown
 * sweeps the same mark if a run is killed.
 */
export const UI1652_ORG = `${MARK}-ui1652-club`;
/** The same club under a name of 45+ characters, for the long-name header pictures (invented, zz-marked). */
export const UI1652_LONG_ORG = `${MARK}-ui1652-Royal Quillstone Heath & Downs Golf and Country Club`;
/** The club is found by either name, so a picture can rename it and the rest still reach it. */
const EITHER = { name: { in: [UI1652_ORG, UI1652_LONG_ORG] } };
export const UI1652_MEMBER = `${MARK}-ui1652-member@example.invalid`;
export const UI1652_STAFF = `${MARK}-ui1652-staff@example.invalid`;
const OTHER = `${MARK}-ui1652-captain@example.invalid`;

const sign = (v) => {
  const secret = process.env.AUTH_SECRET ?? "dev-secret";
  return `${v}.${createHmac("sha256", secret).update(v).digest("base64url")}`;
};

export async function teardownUi1652() {
  const prisma = new PrismaClient();
  try {
    // Events first (their players, threads and messages go with them), then the club and the people.
    await prisma.event.deleteMany({ where: { organization: EITHER } });
    await prisma.organization.deleteMany({ where: EITHER });
    await prisma.user.deleteMany({ where: { email: { in: [UI1652_MEMBER, UI1652_STAFF] } } });
  } finally {
    await prisma.$disconnect();
  }
}

/** Seed from clean; returns each person's signed session cookie. */
export async function seedUi1652() {
  await teardownUi1652();
  const prisma = new PrismaClient();
  try {
    const org = await prisma.organization.create({
      data: { name: UI1652_ORG, kind: "club", themeAppearance: "dark", themeKey: "claret" },
    });
    const member = await prisma.user.create({
      data: { email: UI1652_MEMBER, name: "Mia Zed", password: "x:unusable", emailVerifiedAt: new Date() },
    });
    const staff = await prisma.user.create({
      data: { email: UI1652_STAFF, name: "Sol Zed", password: "x:unusable", emailVerifiedAt: new Date() },
    });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: member.id, role: "member" } });
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: staff.id, role: "owner" } });
    const event = await prisma.event.create({
      data: {
        name: `${MARK}-ui1652-casual-round`,
        organizationId: org.id,
        status: "live",
        shape: "match",
        format: "stroke",
        dates: "",
        course: "Zed Meadows",
        city: "Dayton, OH",
        address: "",
        regDeadline: "",
        shareToken: `${MARK}-ui1652-token`,
      },
    });
    let seed = 1;
    for (const [email, name] of [
      [UI1652_MEMBER, "Mia Zed"],
      [UI1652_STAFF, "Sol Zed"],
    ]) {
      await prisma.player.create({ data: { eventId: event.id, name, email, handicap: 12, seed: seed++, status: "confirmed" } });
    }
    await prisma.thread.create({
      data: {
        organizationId: org.id,
        eventId: event.id,
        scopeKey: "event:",
        title: "",
        createdByKey: OTHER,
        createdByName: "Cap Zed",
      },
    });
    return { member: sign(signedInNow(member.id)), staff: sign(signedInNow(staff.id)) };
  } finally {
    await prisma.$disconnect();
  }
}

/** The club's ground — what the app reads: `Organization.themeAppearance`, "light" or "dark". */
export async function setGround(appearance) {
  const prisma = new PrismaClient();
  try {
    await prisma.organization.updateMany({ where: EITHER, data: { themeAppearance: appearance } });
  } finally {
    await prisma.$disconnect();
  }
}

/** The club under its long name (true) or its short one (false). */
export async function setLongClubName(long) {
  const prisma = new PrismaClient();
  try {
    await prisma.organization.updateMany({ where: EITHER, data: { name: long ? UI1652_LONG_ORG : UI1652_ORG } });
  } finally {
    await prisma.$disconnect();
  }
}

/** Exactly `n` messages from somebody else that nobody here has read (the Messages badge counts them). */
export async function setUnread(n) {
  const prisma = new PrismaClient();
  try {
    const thread = await prisma.thread.findFirstOrThrow({ where: { organization: EITHER } });
    await prisma.message.deleteMany({ where: { threadId: thread.id } });
    await prisma.threadRead.deleteMany({ where: { threadId: thread.id } });
    const now = Date.now();
    for (let i = 0; i < n; i++) {
      await prisma.message.create({
        data: { threadId: thread.id, authorKey: OTHER, authorName: "Cap Zed", body: `zz note ${i + 1}`, createdAt: new Date(now - (n - i) * 1000) },
      });
    }
    await prisma.thread.update({ where: { id: thread.id }, data: { lastMessageAt: new Date(now) } });
  } finally {
    await prisma.$disconnect();
  }
}
