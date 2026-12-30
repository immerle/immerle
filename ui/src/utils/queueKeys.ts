/**
 * A key per queue entry that follows it when it moves: its id, and which
 * occurrence it is, since the same track can be queued twice.
 */
export function queueKeys(ids: string[]): string[] {
  const seen = new Map<string, number>();
  return ids.map((id) => {
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return `${id}:${n}`;
  });
}
