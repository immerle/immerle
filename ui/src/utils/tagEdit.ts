import type { AdminTrack, TrackEdit } from '../api/immerle/types';

/** The tag editor's fields, in form order. */
export const EDIT_FIELDS = ['title', 'artist', 'album', 'albumArtist', 'genre', 'year', 'trackNo', 'discNo'] as const;
export type EditField = (typeof EDIT_FIELDS)[number];
/** Title and track number belong to one track: a multi-selection edit hides them. */
export const BULK_FIELDS: readonly EditField[] = ['artist', 'album', 'albumArtist', 'genre', 'year', 'discNo'];
export const NUMBER_FIELDS: readonly EditField[] = ['year', 'trackNo', 'discNo'];

export type FieldValues = Record<EditField, string>;

const num = (n?: number) => (n ? String(n) : '');

export function fieldValue(t: AdminTrack, f: EditField): string {
  switch (f) {
    case 'title':
      return t.title;
    case 'artist':
    case 'album':
    case 'albumArtist':
    case 'genre':
      return t[f] ?? '';
    case 'year':
      return num(t.year);
    case 'trackNo':
      return num(t.track);
    case 'discNo':
      return num(t.discNo);
  }
}

/** Each field's value when every track has the same one, else null ("several values"). */
export function sharedValues(tracks: AdminTrack[]): Record<EditField, string | null> {
  const out = {} as Record<EditField, string | null>;
  for (const f of EDIT_FIELDS) {
    const first = tracks.length ? fieldValue(tracks[0], f) : '';
    out[f] = tracks.every((t) => fieldValue(t, f) === first) ? first : null;
  }
  return out;
}

/** The request for the fields the user changed, and only those: text trimmed, an empty number clears it. */
export function buildEdit(values: FieldValues, changed: Iterable<EditField>): TrackEdit {
  const edit: Record<string, string | number> = {};
  for (const f of changed) {
    edit[f] = NUMBER_FIELDS.includes(f) ? Number(values[f]) || 0 : values[f].trim();
  }
  return edit as TrackEdit;
}

/** How many tracks keep their tags out of the file, per reason. */
export function readOnlyCounts(tracks: AdminTrack[]): [reason: string, count: number][] {
  const counts = new Map<string, number>();
  for (const t of tracks) {
    if (t.tagsWritable) continue;
    const reason = t.tagsReadOnlyReason ?? 'read_only';
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts];
}
