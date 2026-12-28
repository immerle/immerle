import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/store';
import { qk } from './keys';
import type { AlbumSortKey, SongSortKey } from '../api/immerle/client';
import type { Sort } from '../utils/sortRows';

/** All library/browse hooks. Each reads the live client from the auth store. */

export function useArtist(id: string) {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: qk.artist(id),
    enabled: !!client && !!id,
    queryFn: () => client!.getArtist(id),
  });
}

/** The artist's tracks this account played most. Empty until one was played. */
export function useArtistTopSongs(id: string) {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: qk.artistTopSongs(id),
    enabled: !!client && !!id,
    queryFn: () => client!.getArtistTopSongs(id, 5),
    select: (songs) => songs.filter((s) => s.playCount),
  });
}

export function useAlbum(id: string) {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: qk.album(id),
    enabled: !!client && !!id,
    queryFn: () => client!.getAlbum(id),
  });
}

export function useAlbumList(type: string, genre?: string) {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: qk.albumList(type, genre),
    enabled: !!client,
    queryFn: () => client!.getAlbumList(type, { size: 100, genre }),
  });
}

const ALBUM_PAGE = 60;

/** Every album of the library, a page at a time, sorted server-side. */
export function useAllAlbums(sort: Sort) {
  const client = useAuth((s) => s.client);
  const order = sort.desc ? 'desc' : 'asc';
  return useInfiniteQuery({
    queryKey: qk.allAlbums(`${sort.key}:${order}`),
    enabled: !!client,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      client!.getAlbumList('alphabeticalByName', { size: ALBUM_PAGE, offset: pageParam, sort: sort.key as AlbumSortKey, order }, signal),
    getNextPageParam: (last, pages) => (last.length < ALBUM_PAGE ? undefined : pages.length * ALBUM_PAGE),
  });
}

const SONG_PAGE = 200;

/** Every track of the library, a page at a time, sorted and filtered server-side. */
export function useAllSongs(sort: Sort, query: string) {
  const client = useAuth((s) => s.client);
  const order = sort.desc ? 'desc' : 'asc';
  return useInfiniteQuery({
    queryKey: qk.allSongs(`${sort.key}:${order}`, query),
    enabled: !!client,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      client!.getSongs({ sort: sort.key as SongSortKey, order, query, count: SONG_PAGE, offset: pageParam }, signal),
    getNextPageParam: (last, pages) => (last.length < SONG_PAGE ? undefined : pages.length * SONG_PAGE),
  });
}

export function useArtists() {
  const client = useAuth((s) => s.client);
  return useQuery({ queryKey: qk.artists, enabled: !!client, queryFn: ({ signal }) => client!.getArtists(signal) });
}

export function useGenres() {
  const client = useAuth((s) => s.client);
  return useQuery({ queryKey: qk.genres, enabled: !!client, queryFn: ({ signal }) => client!.getGenres(signal) });
}

export function useSongsByGenre(genre: string) {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: qk.songsByGenre(genre),
    enabled: !!client && !!genre,
    queryFn: () => client!.getSongsByGenre(genre, 200),
  });
}

export function useStarred() {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: qk.starred,
    enabled: !!client,
    queryFn: () => client!.getStarred(),
  });
}
