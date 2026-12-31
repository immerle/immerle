import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useAuth } from '../auth/store';
import { SearchTypeFilter } from '../search/store';
import { splitHits } from '../search/hits';
import { qk } from './keys';

/** Debounce any fast-changing value (used for live search input). */
export function useDebounced<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

/**
 * Live search, scoped server-side to `typeFilter`. The library answers at once
 * while the online catalogs can take seconds, so both are asked in parallel and
 * shown as they arrive. Caller must debounce the query (see
 * {@link useDebounced}). Not cached (staleTime/gcTime 0), so retyping or
 * switching the filter always shows the loading state.
 */
export function useSearch(query: string, typeFilter: SearchTypeFilter) {
  const client = useAuth((s) => s.client);
  const trimmed = query.trim();
  const type = typeFilter === 'all' ? undefined : typeFilter;
  const common = { enabled: !!client && trimmed.length > 0, staleTime: 0, gcTime: 0 };
  const local = useQuery({
    ...common,
    queryKey: qk.search(trimmed, typeFilter, 'local'),
    queryFn: ({ signal }) => client!.search(trimmed, type, signal, true),
  });
  const all = useQuery({
    ...common,
    queryKey: qk.search(trimmed, typeFilter, 'all'),
    queryFn: ({ signal }) => client!.search(trimmed, type, signal),
  });

  return {
    ...splitHits(local.data, all.data),
    /** Nothing to show yet. */
    loading: local.isFetching && !all.data,
    /** Online catalogs still searching. */
    searchingOnline: all.isFetching,
    failed: local.isError && all.isError,
    onlineFailed: all.isError,
    retry: () => {
      void local.refetch();
      void all.refetch();
    },
  };
}
