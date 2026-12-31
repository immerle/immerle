/** A list's sort: a column key, ascending unless desc. */
export interface Sort {
  key: string;
  desc: boolean;
}

/** Pressing a column header: the same column flips its direction, another one starts ascending. */
export function nextSort(current: Sort, key: string): Sort {
  return current.key === key ? { key, desc: !current.desc } : { key, desc: false };
}

type Value = string | number | undefined | null;

/**
 * A sorted copy of rows. Text compares like a person reads it (case-insensitive,
 * "Track 2" before "Track 10"); missing values always sink to the end.
 */
export function sortRows<T>(rows: readonly T[], sort: Sort, value: (row: T, key: string) => Value): T[] {
  const dir = sort.desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = value(a, sort.key);
    const y = value(b, sort.key);
    const xMissing = x == null || x === '';
    const yMissing = y == null || y === '';
    if (xMissing || yMissing) return xMissing === yMissing ? 0 : xMissing ? 1 : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
    return c * dir;
  });
}
