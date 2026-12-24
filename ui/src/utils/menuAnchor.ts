export interface MenuAnchor {
  x: number;
  y: number;
}

interface WebEvent {
  type?: string;
  clientX?: number;
  clientY?: number;
  currentTarget?: { getBoundingClientRect?: () => { right: number; bottom: number } };
}

/** Where a menu opened by this event goes: at the pointer for a right click, under the button otherwise. */
export function anchorOf(event: unknown): MenuAnchor | undefined {
  const e = event as WebEvent | undefined;
  if (e?.type === 'contextmenu' && e.clientX != null && e.clientY != null) return { x: e.clientX, y: e.clientY };
  const box = e?.currentTarget?.getBoundingClientRect?.();
  return box ? { x: box.right, y: box.bottom } : undefined;
}

const MARGIN = 8;

/** Top-left corner keeping a menu of this size inside the window. */
export function placeMenu(
  anchor: MenuAnchor,
  menu: { width: number; height: number },
  window: { width: number; height: number },
): { left: number; top: number } {
  // Too close to the right edge: open to the left of the anchor.
  const left = anchor.x + menu.width + MARGIN > window.width ? anchor.x - menu.width : anchor.x;
  const top = Math.min(anchor.y, window.height - menu.height - MARGIN);
  return { left: Math.max(MARGIN, left), top: Math.max(MARGIN, top) };
}
