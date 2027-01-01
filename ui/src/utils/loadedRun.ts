/**
 * The unbroken run of loaded rows around `index` in a list with holes (pages
 * not loaded yet), and where `index` sits in it: what playing a row queues, so
 * a jump never chains A-tracks onto Q-tracks.
 */
export function loadedRun<T>(items: readonly (T | undefined)[], index: number): { run: T[]; at: number } {
  let start = index;
  let end = index + 1;
  while (start > 0 && items[start - 1] !== undefined) start--;
  while (end < items.length && items[end] !== undefined) end++;
  return { run: items.slice(start, end) as T[], at: index - start };
}
