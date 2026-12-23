/**
 * A round's course was chosen after it was scored, and something of this reader's moved with it. The sentences are the server's
 * (`services/course-chosen-notes.ts`), in the order they were made; with none there is nothing to draw.
 */
export function CourseChosenNote({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <div role="status" className="card elev-sm" style={{ gap: 8, marginBottom: 12, minWidth: 0 }}>
      {lines.map((line) => (
        <p key={line} style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: "var(--color-text)", overflowWrap: "anywhere" }}>
          {line}
        </p>
      ))}
    </div>
  );
}
