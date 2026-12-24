import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';

/** Phones. Wider screens always get the plain table. */
const NARROW = '(max-width: 700px)';
/** A cell with more text than this gets the full width of its card; badges need more room. */
const LONG_TEXT = 26;
const LONG_BADGE = 18;

/** The visible name of a column; none for a header that only speaks to screen readers. */
function columnName(th: HTMLTableCellElement): string {
  if (th.querySelector('.sr-only')) return '';
  return th.textContent?.trim() ?? '';
}

function set(el: Element, name: string, value: string | boolean) {
  if (value === false || value === '') el.removeAttribute(name);
  else el.setAttribute(name, value === true ? '' : value);
}

/**
 * Gives every cell the name of its column (shown above it, styles.css: table[data-stacked]) and
 * restores the table roles, which some browsers drop when a table is not laid out as one.
 */
function labelCells(table: HTMLTableElement, columns: string[]) {
  set(table, 'role', 'table');
  for (const th of table.tHead?.querySelectorAll('th') ?? []) set(th, 'role', 'columnheader');
  for (const part of table.querySelectorAll('thead, tbody, tfoot')) set(part, 'role', 'rowgroup');
  /** Rows still covered by a cell from above (rowSpan), per column. */
  const covered: number[] = [];
  for (const row of table.rows) {
    set(row, 'role', 'row');
    if (row.parentElement === table.tHead) continue;
    set(
      row,
      'data-continued',
      covered.some((n) => n > 0),
    );
    let col = 0;
    const skipCovered = () => {
      while ((covered[col] ?? 0) > 0) {
        covered[col]!--;
        col++;
      }
    };
    for (const cell of row.cells) {
      skipCovered();
      const name = columns[col] ?? '';
      const title = col === 0;
      const alone = title && cell.colSpan >= columns.length;
      set(cell, 'role', cell.tagName === 'TH' ? 'rowheader' : 'cell');
      set(cell, 'data-title', title && !alone);
      set(cell, 'data-label', title ? '' : name);
      set(
        cell,
        'data-wide',
        title ||
          !name ||
          (cell.textContent ?? '').trim().length >
            (cell.querySelector('.badge') ? LONG_BADGE : LONG_TEXT) ||
          Boolean(cell.querySelector('ul, ol, input, select, textarea, button, .btn')),
      );
      for (let i = 0; cell.rowSpan > 1 && i < cell.colSpan; i++)
        covered[col + i] = cell.rowSpan - 1;
      col += cell.colSpan;
    }
    skipCovered();
  }
}

/**
 * A data table. On a phone a table with many columns used to continue out of sight to the right,
 * where the status and the buttons usually are; there each row becomes a card with every value
 * under the name of its column. Tables of up to three columns that fit stay tables.
 */
export function Table({ caption, children }: { caption: string; children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLTableElement>(null);
  const [stacked, setStacked] = useState(false);

  useLayoutEffect(() => {
    const table = ref.current;
    if (!table) return;
    const narrow = window.matchMedia(NARROW);
    let isStacked = false;
    const update = () => {
      const heads = [...(table.tHead?.rows[0]?.cells ?? [])];
      const columns = heads.flatMap((th) => Array<string>(th.colSpan).fill(columnName(th)));
      const box = wrap.current;
      isStacked =
        narrow.matches &&
        columns.length > 1 &&
        (isStacked ||
          columns.filter(Boolean).length > 3 ||
          (box !== null && box.scrollWidth > box.clientWidth + 1));
      if (isStacked) labelCells(table, columns);
      setStacked(isStacked);
    };
    const onWidth = () => {
      if (!narrow.matches) isStacked = false;
      update();
    };
    update();
    narrow.addEventListener('change', onWidth);
    // Rows come and go without this component rendering (paging, opened details).
    const rows = new MutationObserver(() => narrow.matches && update());
    rows.observe(table, { childList: true, subtree: true, characterData: true });
    return () => {
      narrow.removeEventListener('change', onWidth);
      rows.disconnect();
    };
  }, []);

  return (
    <div ref={wrap} className="table-wrap" tabIndex={0} role="region" aria-label={caption}>
      <table ref={ref} data-stacked={stacked || undefined}>
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  );
}

/**
 * The first entries of a long list, and a button for the rest. `atLeast` keeps entries that must
 * never be behind the button (e.g. all critical results, which are sorted first).
 */
export function FirstOf<T>({
  items,
  first = 10,
  atLeast = 0,
  children,
}: {
  items: T[];
  first?: number;
  atLeast?: number;
  children: (shown: T[]) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const limit = Math.max(first, atLeast);
  // A button for one or two more would take as much room as they do.
  const long = items.length > limit + 2;
  return (
    <>
      {children(long && !all ? items.slice(0, limit) : items)}
      {long && (
        <button
          type="button"
          className="show-all"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? t('Show fewer') : t('Show all {count}', { count: items.length })}
        </button>
      )}
    </>
  );
}
