/** How a click changes a selection: Ctrl/Cmd toggles one row, Shift selects from the last clicked row. */
export type SelectMode = 'toggle' | 'range';

/**
 * The selection after clicking row `index` of `ids`. `anchor` is the row
 * clicked last (without Shift): a range runs from it and replaces the selection.
 * A range over rows not loaded yet (undefined ids) selects the clicked row
 * alone, rather than silently skipping some.
 */
export function nextSelection(
  selected: ReadonlySet<string>,
  ids: readonly (string | undefined)[],
  index: number,
  anchor: number | null,
  mode: SelectMode,
): { selected: Set<string>; anchor: number } {
  const id = ids[index]!;
  if (mode === 'range' && anchor != null && anchor < ids.length) {
    const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
    const range = ids.slice(from, to + 1);
    if (range.includes(undefined)) return { selected: new Set([id]), anchor: index };
    return { selected: new Set(range as string[]), anchor };
  }
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return { selected: next, anchor: index };
}

/** The modifier keys of a web click, null for a plain click or a touch. */
export function selectModeOf(event: unknown): SelectMode | null {
  const e = event as { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; nativeEvent?: { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean } } | undefined;
  const k = e?.nativeEvent ?? e;
  if (k?.shiftKey) return 'range';
  if (k?.metaKey || k?.ctrlKey) return 'toggle';
  return null;
}
