#!/usr/bin/env node
/**
 * J18: HOW MANY HonoursEntry ROWS HOLD A PLAYER, NOTHING, OR A NON-PLAYER (TEAM) ID.
 * Read-only, counts only (hard rules 1 and 2):  node --env-file=.env scripts/count-honours-holders.mjs
 * Refuses a database that is not on this machine.
 */
import { PrismaClient } from "@prisma/client";

const url = process.env.DATABASE_URL ?? "";
let host = "";
try {
  host = new URL(url).hostname.toLowerCase();
} catch {}
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  console.error("DATABASE_URL is not on this machine. Refusing.");
  process.exit(2);
}
const prisma = new PrismaClient();
try {
  const rows = await prisma.honoursEntry.findMany({ select: { playerId: true } });
  const ids = rows.map((r) => r.playerId).filter(Boolean);
  const known = new Set((await prisma.player.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((p) => p.id));
  const c = { player: 0, none: 0, team: 0 };
  for (const r of rows) c[!r.playerId ? "none" : known.has(r.playerId) ? "player" : "team"]++;
  console.log(JSON.stringify({ total: rows.length, ...c }));
} finally {
  await prisma.$disconnect();
}
