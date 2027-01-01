import { afterEach, describe, expect, it } from "vitest";
import { pressable } from "./pressable";
import { useHeldRows } from "@/components/room/useHeldRows";

/** A list that somebody is pressing in stands still: what leaves keeps its place, what comes is put at the end (1 Jan 2027). */
interface Row { id: string; says: string }
const row = (id: string, says = id): Row => ({ id, says });
const ADA = row("zz-ada", "Ada, signed");
const BEN = row("zz-ben", "Ben, signed");
const CAL = row("zz-cal", "Cal, signed");

function List({ rows, round }: { rows: Row[]; round: string }) {
  return <ol>{useHeldRows(rows, round).map((h) => <li key={h.first.id}>{`${h.row.says}${h.gone ? " (gone)" : ""}, first ${h.first.says}`}</li>)}</ol>;
}

let drawn: Awaited<ReturnType<typeof pressable>> | null = null;
afterEach(() => {
  drawn?.close();
  drawn = null;
});
const lines = () => drawn!.box.all().filter((n) => n.nodeName === "LI").map((n) => n.textContent);

describe("a list that holds its rows", () => {
  it("one that leaves keeps its place and its last words; one that comes is at the end, wherever the club's list has it", async () => {
    drawn = await pressable(<List rows={[ADA, BEN]} round="1" />);
    drawn.show(<List rows={[CAL, BEN]} round="1" />);
    expect(lines()).toEqual(["Ada, signed (gone), first Ada, signed", "Ben, signed, first Ben, signed", "Cal, signed, first Cal, signed"]);
  });

  it("one that comes back is where it was, with the words it has now and the ones it was first seen with", async () => {
    drawn = await pressable(<List rows={[ADA, BEN]} round="1" />);
    drawn.show(<List rows={[BEN]} round="1" />);
    drawn.show(<List rows={[BEN, row("zz-ada", "Ada, approved")]} round="1" />);
    expect(lines()).toEqual(["Ada, approved, first Ada, signed", "Ben, signed, first Ben, signed"]);
  });

  it("another round begins again, in the club's own order", async () => {
    drawn = await pressable(<List rows={[ADA, BEN]} round="1" />);
    drawn.show(<List rows={[BEN]} round="2" />);
    expect(lines()).toEqual(["Ben, signed, first Ben, signed"]);
    drawn.show(<List rows={[CAL, BEN]} round="2" />);
    expect(lines()[0]).toBe("Ben, signed, first Ben, signed");
  });
});
