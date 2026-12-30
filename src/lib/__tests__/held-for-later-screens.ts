import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PrismaClient } from "@prisma/client";
import { eventAt, playerAt, roundAt } from "./held-for-later-fixture";

/** The two entry screens as the page answers with them, for the rows of what is held (`held-for-later`). */
type Part = ReactElement<Record<string, unknown>>;

/** Every element a page answers with. */
export function drawnParts(node: unknown, out: Part[] = []): Part[] {
  if (Array.isArray(node)) for (const n of node) drawnParts(n, out);
  else if (isValidElement(node)) {
    const part = node as Part;
    out.push(part);
    for (const value of Object.values(part.props)) drawnParts(value, out);
  }
  return out;
}

/** A tournament of four with a round of players and a round of two sides. */
export async function heldClub(prisma: PrismaClient, tag: string) {
  const eventId = await eventAt(prisma, tag, "weekend", { shape: "single" });
  const flight = await prisma.group.create({ data: { eventId, name: `${tag} flight`, position: 0 } });
  const people: string[] = [];
  for (const who of ["ann", "ben", "cal", "dot"]) people.push(await playerAt(prisma, tag, eventId, who, flight.id));
  const medal = await roundAt(prisma, eventId, 0, "Stroke Play Round", "Stroke Play");
  const pairs = await roundAt(prisma, eventId, 1, "Stroke Play Round", "Four-Ball");
  for (const [i, members] of [people.slice(0, 2), people.slice(2)].entries()) {
    await prisma.team.create({ data: { eventId, stageId: pairs, name: `${tag} side ${i + 1}`, members: { create: members.map((playerId, position) => ({ playerId, position })) } } });
  }
  return { eventId, medal, pairs, people };
}

/**
 * Score entry's own buttons on a round of players, drawn from what the page hands it; and on a round of sides, whether the page draws the
 * file reader (the one part handed the round's `field` and its `team`) and the sides' cards.
 */
export function uploadOn(parts: Part[]) {
  const players = parts.find((p) => "scoresShown" in p.props && "rounds" in p.props);
  return {
    html: players ? renderToStaticMarkup(players) : "",
    importForSides: parts.some((p) => "field" in p.props && typeof p.props.team === "object" && p.props.team !== null && "sides" in p.props.team),
    sideCards: parts.some((p) => "sideCards" in p.props && "scoresShown" in p.props),
  };
}
