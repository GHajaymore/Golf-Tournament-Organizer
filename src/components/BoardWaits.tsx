/**
 * What stands in place of a board whose scores cannot be worked out: the round was scored off a card with no stroke index
 * (`boardWaitsFor`, services/tournament). Every screen, print and television draws it from here, and never beside a table.
 */
export function BoardWaits({ words }: { words: string }) {
  return (
    <p className="card elev-sm" data-board-waits="" style={{ margin: 0, fontSize: 14, lineHeight: 1.6, minWidth: 0, overflowWrap: "anywhere" }}>
      {words}
    </p>
  );
}
