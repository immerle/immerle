/** How a click changes a selection: Ctrl/Cmd toggles one row, Shift selects from the last clicked row. */
export type SelectMode = 'toggle' | 'range';

/**
 * The selection after clicking row `index` of `ids`. `anchor` is the row
 * clicked last (without Shift): a range runs from it and replaces the selection.
 */
export function nextSelection(
  selected: ReadonlySet<string>,
  ids: readonly string[],
  index: number,
  anchor: number | null,
  mode: SelectMode,
): { selected: Set<string>; anchor: number } {
  if (mode === 'range' && anchor != null && anchor < ids.length) {
    const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
    return { selected: new Set(ids.slice(from, to + 1)), anchor };
  }
  const next = new Set(selected);
  const id = ids[index];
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
