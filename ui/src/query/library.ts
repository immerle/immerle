import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueries, useQuery, UseQueryResult } from '@tanstack/react-query';
import { useAuth } from '../auth/store';
import { qk } from './keys';
import type { AlbumSortKey, SongSortKey } from '../api/immerle/client';
import type { ListIndexView } from '../api/immerleApi';
import type { Album, Song } from '../api/subsonic/types';
import type { Initial } from '../utils/letterIndex';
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

/** A long list sorted by the server, of which any page can be loaded. */
export interface SparseList<T> {
  /** The whole list, undefined where its page is not loaded yet. */
  items: (T | undefined)[];
  /** Where each initial starts, when the server sends them (text sorts only). */
  initials: Initial[] | null;
  isLoading: boolean;
  isError: boolean;
  /** Growing from the top, the next page is on its way. */
  isFetchingMore: boolean;
  refetch: () => void;
  /** For FlashList: loads the pages of the rows in view. */
  onViewableItemsChanged: (info: { viewableItems: { index: number | null }[] }) => void;
  /** For FlashList: while the list grows from the top, loads the next page. */
  onEndReached: () => void;
}

/**
 * A list of `index.total` rows, loaded a page at a time wherever the user
 * looks: FlashList reports the rows in view once they stayed there a moment
 * (its 250ms minimumViewTime), so sliding across the alphabet does not load
 * every letter in between. Until the index arrives, or from a server without
 * it, the list grows a page at a time from the top.
 */
function useSparsePages<T>(
  key: readonly unknown[],
  pageSize: number,
  fetchPage: (offset: number, signal: AbortSignal) => Promise<T[]>,
  fetchIndex: (signal: AbortSignal) => Promise<ListIndexView | null>,
): SparseList<T> {
  const client = useAuth((s) => s.client);
  const id = JSON.stringify(key);
  const [wanted, setWanted] = useState({ id, pages: [0] });
  const pages = useMemo(() => (wanted.id === id ? wanted.pages : [0]), [wanted, id]);
  const index = useQuery({ queryKey: [...key, 'index'], enabled: !!client, queryFn: ({ signal }) => fetchIndex(signal) });
  const total = index.data?.total;

  const combine = useCallback(
    (results: UseQueryResult<T[]>[]) => ({
      datas: results.map((r) => r.data),
      first: results[0],
      fetching: results.some((r) => r.isFetching && !r.data),
      refetch: () => results.forEach((r) => void r.refetch()),
    }),
    [],
  );
  const loaded = useQueries({
    queries: pages.map((page) => ({ queryKey: [...key, page], enabled: !!client, queryFn: ({ signal }: { signal: AbortSignal }) => fetchPage(page * pageSize, signal) })),
    combine,
  });

  const items = useMemo(() => {
    const byPage = new Map(pages.map((page, i) => [page, loaded.datas[i]]));
    if (total == null) {
      const out: T[] = [];
      for (let page = 0; byPage.get(page); page++) {
        const data = byPage.get(page)!;
        out.push(...data);
        if (data.length < pageSize) break;
      }
      return out;
    }
    const out: (T | undefined)[] = new Array(total).fill(undefined);
    byPage.forEach((data, page) => data?.slice(0, total - page * pageSize).forEach((item, i) => (out[page * pageSize + i] = item)));
    return out;
  }, [pages, loaded.datas, total, pageSize]);

  // FlashList keeps the first onViewableItemsChanged it gets: it reads the rest through refs.
  const live = useRef({ id, total });
  useEffect(() => {
    live.current = { id, total };
  }, [id, total]);
  const want = useCallback((more: number[]) => {
    setWanted((w) => {
      const had = w.id === live.current.id ? w.pages : [0];
      const add = more.filter((p) => !had.includes(p));
      return add.length ? { id: live.current.id, pages: [...had, ...add] } : w;
    });
  }, []);
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: { index: number | null }[] }) => {
      const rows = viewableItems.map((v) => v.index ?? 0);
      if (!rows.length || live.current.total == null) return;
      // Half a page ahead either way, so a slow scroll rarely meets an empty row.
      const from = Math.max(0, Math.min(...rows) - pageSize / 2);
      const to = Math.min(live.current.total - 1, Math.max(...rows) + pageSize / 2);
      const more: number[] = [];
      for (let p = Math.floor(from / pageSize); p <= Math.floor(to / pageSize); p++) more.push(p);
      want(more);
    },
    [pageSize, want],
  );
  const full = total == null && items.length > 0 && items.length % pageSize === 0;
  const onEndReached = () => {
    if (full && !loaded.fetching) want([items.length / pageSize]);
  };

  return {
    items,
    initials: index.data?.initials ?? null,
    isLoading: !!loaded.first?.isLoading,
    isError: !!loaded.first?.isError,
    isFetchingMore: total == null && loaded.fetching,
    refetch: () => {
      void index.refetch();
      loaded.refetch();
    },
    onViewableItemsChanged,
    onEndReached,
  };
}

const ALBUM_PAGE = 60;

/** Every album of the library, sorted server-side, a page at a time. */
export function useAllAlbums(sort: Sort): SparseList<Album> {
  const client = useAuth((s) => s.client);
  const order = sort.desc ? 'desc' : 'asc';
  const key = sort.key as AlbumSortKey;
  return useSparsePages(
    qk.allAlbums(`${sort.key}:${order}`),
    ALBUM_PAGE,
    (offset, signal) => client!.getAlbumList('alphabeticalByName', { size: ALBUM_PAGE, offset, sort: key, order }, signal),
    (signal) => client!.getAlbumIndex({ sort: key, order }, signal),
  );
}

const SONG_PAGE = 200;

/** Every track of the library, sorted and filtered server-side, a page at a time. */
export function useAllSongs(sort: Sort, query: string): SparseList<Song> {
  const client = useAuth((s) => s.client);
  const order = sort.desc ? 'desc' : 'asc';
  const key = sort.key as SongSortKey;
  return useSparsePages(
    qk.allSongs(`${sort.key}:${order}`, query),
    SONG_PAGE,
    (offset, signal) => client!.getSongs({ sort: key, order, query, count: SONG_PAGE, offset }, signal),
    (signal) => client!.getSongIndex({ sort: key, order, query }, signal),
  );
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
