/**
 * THE JOB A PRESS DOOR SENT SOMEBODY HERE FOR (`/dashboard?job=publish`), TAKEN OFF THE ADDRESS once it has been answered, so a reload
 * opens nothing a second time. The rest of the address, a preview's words among it, stays. Whoever answers the job calls this: the
 * status card, or Home's Dock where the new Home is shown.
 */
export function takeJobOffAddress(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has("job")) return;
  url.searchParams.delete("job");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}
