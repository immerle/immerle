import type { SearchHit } from '../api/immerle/catalog';

function hitKey(hit: SearchHit): string {
  switch (hit.type) {
    case 'artist':
      return `artist:${hit.artist.id}`;
    case 'album':
      return `album:${hit.album.id}`;
    case 'song':
      return `song:${hit.song.id}`;
    case 'playlist':
      return `playlist:${hit.playlist.id}`;
    case 'radio':
      return `radio:${hit.radio.id}`;
    case 'spotifyPlaylist':
      return `spotify:${hit.spotify.id}`;
  }
}

/**
 * Separates what the library has from what only the online catalogs found, so
 * late results are appended below instead of moving rows under the cursor.
 * When the local search failed, everything found is listed as one.
 */
export function splitHits(
  local: SearchHit[] | undefined,
  all: SearchHit[] | undefined,
): { library: SearchHit[]; online: SearchHit[] } {
  if (!local) return { library: all ?? [], online: [] };
  const known = new Set(local.map(hitKey));
  return { library: local, online: (all ?? []).filter((h) => !known.has(hitKey(h))) };
}
