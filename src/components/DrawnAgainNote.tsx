"use client";
import { useEffect, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "./Icon";
import { matchAsItIs } from "@/lib/domain/card-write";
import type { DrawnSides } from "@/lib/domain/match-card-base";

/**
 * WHAT A MATCH DRAWN AGAIN HAS TO SAY (n13, 23 Dec 2026): on a phone's card, on Score entry and on Rounds, in one look. The
 * words come from the club (`drawn-again.ts`) or from `card-write.ts`; nothing here writes a sentence. Names stand in them, so
 * they wrap, and a long one never pushes a 320px page sideways.
 */
export function DrawnAgainNote({ lines, spoken = false, children }: { lines: readonly string[]; /** Read out as it appears: it answers a press, or says why a card takes none. */ spoken?: boolean; children?: ReactNode }) {
  if (lines.length === 0) return null;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        minWidth: 0,
        margin: "0 0 12px",
        padding: "10px 12px",
        borderRadius: "var(--radius-md)",
        background: "color-mix(in srgb, var(--color-warning) 14%, transparent)",
      }}
    >
      <div role={spoken ? "status" : undefined} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {lines.map((line, i) => (
          <p key={line} style={{ margin: 0, fontSize: 14, lineHeight: 1.5, overflowWrap: "anywhere" }}>
            {i === 0 && <Icon name="warning-circle" />} {line}
          </p>
        ))}
      </div>
      {children}
    </div>
  );
}

/** The one press beside those words: this page drawn again, on the match as it is now. `name` is the club's ("zz-Cat v zz-Ann"). */
export function OpenMatch({ name }: { name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button type="button" className="btn btn-name btn-primary" style={{ alignSelf: "flex-start" }} disabled={pending} onClick={() => startTransition(() => router.refresh())}>
      {`Open ${name}`}
    </button>
  );
}

/** What the club said of a copy this phone kept for another pair, and the match it named as it is now. */
export type Told = { words: string; open?: string };

/** That sentence, above a card that takes scores again. The press is there only where this page draws some other match than the one named. */
export function ToldOfACopy({ told, page }: { told: Told; page: DrawnSides }) {
  const elsewhere = told.open && told.open !== matchAsItIs({ a: page.names[0], b: page.names[1] }) ? told.open : null;
  return (
    <DrawnAgainNote spoken lines={[told.words]}>
      {elsewhere && <OpenMatch name={elsewhere} />}
    </DrawnAgainNote>
  );
}

/** A copy for another pair was TAKEN: the match holds that pair again, so this page is the old one. It is drawn again, by itself. */
export function DrawThisPageAgain() {
  const router = useRouter();
  useEffect(() => {
    router.refresh();
  }, [router]);
  return null;
}
