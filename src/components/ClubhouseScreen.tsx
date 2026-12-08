"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { nextPage, pageDwellMs, pageHeight, pageStarts, pageWords, rowsPerColumn, seatFor, tailStarts, type Atom } from "@/lib/domain/clubhouse-pages";

/**
 * THE PUBLIC BOARD ON A TV IN THE CLUBHOUSE (2026-10-24).
 *
 * `/live/<token>?screen=clubhouse`. The board itself is the page's own — the
 * same `liveBoard` view, the same components, behind the same credential and
 * visibility check — so this screen cannot show more than the board shows:
 * it is only the frame. What the frame does:
 *
 *   - large type: the whole board is drawn bigger as the screen gets bigger
 *     (`zoom`, set by the screen's size below), read from across a bar on a
 *     1920x1080 TV and still whole on 1280x720;
 *   - no chrome: no round picker, no buttons, nothing to press;
 *   - a page at a time: when the board is taller than the screen it shows one
 *     screen of it, then the next, then starts again (`pageStarts` breaks the
 *     pages between rows). Each page stays up `pageDwellMs` of its rows;
 *   - the field is a TV's worth of rows (2026-12-08): one band for the head,
 *     one line to a row, and from 1200px wide in landscape two columns, places
 *     1..N down the left and N+1.. down the right, about twenty rows a page at
 *     1280x720 where it was five. The columns are a grid the screen seats each
 *     row in (`seatFor`), so a page is still a vertical slice and the paging
 *     below is unchanged;
 *   - motion only where the viewer allows it: the page slides to the next one,
 *     and under prefers-reduced-motion it simply switches;
 *   - it refreshes on the board's own cadence, because the page renders the
 *     board's own `LiveRefresh` in `foot`.
 *
 * The frame measures in the screen's own pixels: the view that clips the board
 * is not zoomed, so its height and the rows' positions inside it are read in
 * one unit (and corrected by the ratio of the two, for an engine that reports
 * a zoomed element's box unzoomed).
 */

const ATOMS = "li, tr, h2, h3, p, [role='separator']";
/** The player list the TV draws one line to a row (`PlayerLeaderboard tv`). */
const ROWS = "ol.ch-rows";
/** From here the board is two columns; narrower or taller-than-wide it stays one. */
const TWO_COLUMNS = "(min-width: 1200px) and (orientation: landscape)";

/**
 * The frame's own sheet. The board inside keeps its own styles; this sets the
 * size it is drawn at and the frame round it.
 *
 * `zoom` steps rather than scales smoothly, so a size is a size: 1280x720 draws
 * the board a little larger than a laptop does, 1920x1080 about half as large
 * again. Each step asks for the HEIGHT as well, so a wide, short window is not
 * zoomed into a single row a page.
 */
const CLUBHOUSE_CSS = `
.clubhouse { position: fixed; inset: 0; display: flex; flex-direction: column; overflow: hidden;
  background: var(--color-bg); color: var(--color-text); padding: 0 24px; }
.clubhouse .ch-z { zoom: 1; }
.clubhouse .ch-head, .clubhouse .ch-board, .clubhouse .ch-foot { width: 100%; max-width: 960px; margin: 0 auto; }
.clubhouse.ch-two .ch-head, .clubhouse.ch-two .ch-board, .clubhouse.ch-two .ch-foot { max-width: 1840px; }
.clubhouse .ch-head { padding: 10px 0 8px; flex: none; display: flex; flex-wrap: wrap; align-items: center; column-gap: 28px; row-gap: 6px;
  border-bottom: 1px solid var(--color-divider); }
.clubhouse .ch-head > .ch-brand { order: -2; flex: none; margin: 0 !important; }
.clubhouse .ch-head > header { order: -1; flex: 1 1 0; min-width: 0; margin: 0 !important; display: grid;
  grid-template-columns: auto minmax(0, 1fr); align-items: center; column-gap: 16px; }
.clubhouse .ch-head > header > div { grid-column: 1; grid-row: 1; }
.clubhouse .ch-head > header > h1 { grid-column: 2; grid-row: 1; margin: 0 !important; font-size: 30px; }
.clubhouse .ch-head > header > p { grid-column: 2; grid-row: 2; margin: 2px 0 0 !important; }
.clubhouse .ch-head > aside { order: 1; flex: none; margin: 0 !important; padding: 4px 10px !important; }
.clubhouse .ch-head > aside strong { font-size: 15px !important; }
.clubhouse .ch-head > aside span { font-size: 13px !important; }
.clubhouse .ch-head > :not(.ch-brand):not(header):not(aside) { order: 2; flex-basis: 100%; }
.clubhouse .ch-rows > li > div { padding: 6px 14px !important; gap: 14px !important; line-height: 1.2 !important; }
.clubhouse .ch-rows > li > div > span:last-child { font-size: 26px !important; }
.clubhouse .ch-rows > li > div > span:nth-child(2) { display: flex !important; align-items: baseline; flex-wrap: nowrap; gap: 4px 14px; }
.clubhouse .ch-rows > li > div > span:nth-child(2) > span:first-child { flex: none; max-width: 100%; font-size: 19px !important; }
.clubhouse .ch-rows > li > div > span:nth-child(2) > span:nth-child(2) { margin: 0 !important; flex: 0 1 auto; min-width: 0;
  font-size: 15px !important; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.clubhouse.ch-two .ch-rows { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: 40px; align-items: start; }
.clubhouse .ch-view { flex: 1; min-height: 0; overflow: hidden; position: relative; }
.clubhouse .ch-window { overflow: hidden; height: 100%; }
.clubhouse .ch-slide { transition: transform 600ms ease; will-change: transform; }
.clubhouse .ch-board { padding-bottom: 8px; }
.clubhouse .ch-foot { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 8px 0 12px; border-top: 1px solid var(--color-divider); flex-wrap: wrap; }
.clubhouse .ch-page { font-size: 14px; font-weight: 700; letter-spacing: 0.06em; color: var(--color-neutral-400); }
@media (min-width: 1200px) and (min-height: 650px) { .clubhouse .ch-z { zoom: 1.12; } }
@media (min-width: 1600px) and (min-height: 850px) { .clubhouse .ch-z { zoom: 1.3; } }
@media (min-width: 1880px) and (min-height: 1000px) { .clubhouse .ch-z { zoom: 1.45; } }
@media (min-width: 2500px) and (min-height: 1400px) { .clubhouse .ch-z { zoom: 1.9; } }
@media (prefers-reduced-motion: reduce) { .clubhouse .ch-slide { transition: none; } }
`;

export function ClubhouseScreen({ head, foot, children }: { head: ReactNode; foot: ReactNode; children: ReactNode }) {
  const viewRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const [starts, setStarts] = useState<number[]>([0]);
  const [index, setIndex] = useState(0);
  const [viewHeight, setViewHeight] = useState(0);
  // Two columns where the screen is wide and landscape; read in an effect, so
  // the server and the first paint agree (one column) and a TV settles at once.
  const [two, setTwo] = useState(false);
  // How many rows each page shows, for how long it stays up.
  const [rowsOn, setRowsOn] = useState<number[]>([]);

  useEffect(() => {
    const query = window.matchMedia(TWO_COLUMNS);
    const read = () => setTwo(query.matches);
    read();
    query.addEventListener("change", read);
    return () => query.removeEventListener("change", read);
  }, []);

  // Where the pages break: measured after the board is drawn, and again
  // whenever it changes size or its rows change (a refresh brings new scores).
  useEffect(() => {
    const view = viewRef.current;
    const board = boardRef.current;
    if (!view || !board) return;
    const measure = () => {
      const inner = board.firstElementChild as HTMLElement | null;
      if (!inner) return;
      // The slider is not zoomed, so its height is in the screen's pixels.
      const total = board.offsetHeight;
      const box = inner.getBoundingClientRect();
      // An engine that reports a zoomed element's boxes unzoomed: scale them up.
      const k = box.height > 0 ? total / box.height : 1;
      const scale = Math.abs(k - 1) < 0.02 ? 1 : k;
      const topOf = (el: Element) => (el.getBoundingClientRect().top - box.top) * scale;
      const heightOf = (el: Element) => el.getBoundingClientRect().height * scale;
      const list = inner.querySelector<HTMLElement>(ROWS);
      const items = list ? [...list.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.tagName === "LI") : [];
      let next: number[];
      if (two && items.length > 0) {
        // Seat each row: places 1..N down the left, N+1.. down the right, the
        // next page below. N is what fits the screen, by the tallest row.
        // A row with the cut line in it is taller than the rest, once: its
        // extra comes off the screen, and the column is sized by an ordinary row.
        const plain = items.filter((li) => !li.querySelector("[role='separator']"));
        const base = Math.max(...(plain.length ? plain : items).map(heightOf));
        const extra = Math.max(0, ...items.map(heightOf).map((h) => h - base));
        const perColumn = rowsPerColumn(view.clientHeight - extra, topOf(items[0]), base);
        items.forEach((li, i) => {
          const seat = seatFor(i, perColumn, 2);
          const column = String(seat.column);
          const row = String(seat.row);
          if (li.style.gridColumn !== column) li.style.gridColumn = column;
          if (li.style.gridRow !== row) li.style.gridRow = row;
        });
        // A page is a slice of the grid: it starts at the top of its first row.
        next = [0];
        for (let at = perColumn * 2; at < items.length; at += perColumn * 2) next.push(topOf(items[at]));
        // What follows the list (contests, notes) is paged after the last row-page.
        const listBottom = topOf(list!) + heightOf(list!);
        const below: Atom[] = [...inner.querySelectorAll(ATOMS)]
          .map((el) => ({ top: topOf(el), bottom: topOf(el) + heightOf(el) }))
          .filter((a) => a.top >= listBottom - 0.5);
        next = tailStarts(next, listBottom, below, view.clientHeight, total);
      } else {
        for (const li of items) {
          if (li.style.gridColumn) li.style.gridColumn = "";
          if (li.style.gridRow) li.style.gridRow = "";
        }
        const atoms: Atom[] = [...inner.querySelectorAll(ATOMS)].map((el) => {
          const top = topOf(el);
          return { top, bottom: top + heightOf(el) };
        });
        next = pageStarts(atoms, view.clientHeight, total);
      }
      const shownRows = next.map((from, i) => {
        const to = i + 1 < next.length ? next[i + 1] : Infinity;
        return items.filter((li) => { const t = topOf(li); return t >= from - 0.5 && t < to - 0.5; }).length;
      });
      setRowsOn((prev) => (prev.length === shownRows.length && prev.every((v, i) => v === shownRows[i]) ? prev : shownRows));
      setStarts((prev) => (prev.length === next.length && prev.every((v, i) => Math.abs(v - next[i]) < 1) ? prev : next));
      setViewHeight(view.clientHeight);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(view);
    resize.observe(board);
    const mutate = new MutationObserver(measure);
    mutate.observe(board, { childList: true, subtree: true, characterData: true });
    return () => {
      resize.disconnect();
      mutate.disconnect();
    };
  }, [two]);

  // A board that shrank keeps a page that exists.
  const count = starts.length;
  const shown = Math.min(index, count - 1);

  // Each page stays up for as long as its rows take to read (`pageDwellMs`).
  const dwell = pageDwellMs(rowsOn[shown] ?? 0);
  useEffect(() => {
    if (count <= 1) return;
    const turn = setTimeout(() => setIndex((i) => nextPage(Math.min(i, count - 1), count)), dwell);
    return () => clearTimeout(turn);
  }, [count, shown, dwell]);

  const words = pageWords(shown, count);

  return (
    <main className={two ? "clubhouse ch-two" : "clubhouse"} aria-label="Clubhouse screen" data-page={shown + 1} data-pages={count}>
      <style>{CLUBHOUSE_CSS}</style>
      <div className="ch-z ch-head">{head}</div>
      <div ref={viewRef} className="ch-view">
        {/* The window ends where the next page begins, so the row a page
            breaks before is not half-shown at its foot. */}
        <div className="ch-window" style={count > 1 && viewHeight > 0 ? { height: pageHeight(starts, shown, viewHeight) } : undefined}>
          {/* The slider moves (unzoomed, so a pixel is a screen pixel); the
              board inside it is drawn large. */}
          <div
            ref={boardRef}
            className="ch-slide"
            style={{ transform: shown > 0 ? `translateY(${-starts[shown]}px)` : undefined }}
          >
            <div className="ch-z ch-board">{children}</div>
          </div>
        </div>
      </div>
      <div className="ch-z ch-foot">
        <span className="ch-page" aria-live="off">
          {words}
        </span>
        {foot}
      </div>
    </main>
  );
}
