/**
 * Stroke dots in a box's TOP-LEFT corner (top-right belongs to the sync mark):
 * a dot per shot received, a "+" per shot given back. They are `aria-hidden`;
 * the cell's own name carries the count in words. The shots are the ones the
 * card was handed; this file never works them out.
 */
export function StrokeDots({ shots }: { shots: number }) {
  if (!shots) return null;
  return (
    <span className="c-dots" aria-hidden="true" data-shots={shots}>
      {shots > 0 ? (
        Array.from({ length: shots }, (_, i) => <i key={i} />)
      ) : (
        <b>{"+".repeat(-shots)}</b>
      )}
    </span>
  );
}
