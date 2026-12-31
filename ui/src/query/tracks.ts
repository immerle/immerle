import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/store';
import { TrackEdit } from '../api/immerle/types';
import { invalidateCatalog, qk } from './keys';

/** Admin: paginated, searchable list of downloaded tracks. */
export function useAdminTracks(query: string, limit = 50, offset = 0) {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: [...qk.adminTracks(query), limit, offset] as const,
    enabled: !!client && client.has('libraryAdmin'),
    queryFn: ({ signal }) => client!.adminListTracks({ query, limit, offset }, signal),
  });
}

/** Admin: the tracks a tag editor opens on. */
export function useAdminTracksById(ids: string[]) {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: ['admin', 'tracks', 'byId', ids] as const,
    enabled: !!client && ids.length > 0,
    queryFn: ({ signal }) => client!.adminGetTracks(ids, signal),
  });
}

/**
 * Admin: sonic duplicates, fetched on demand (enabled once asked). Keyed under
 * ['admin', 'tracks'] so deleting a copy refreshes the groups.
 */
export function useSonicDuplicates(enabled: boolean) {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: ['admin', 'tracks', 'sonic-duplicates'] as const,
    enabled: enabled && !!client,
    queryFn: ({ signal }) => client!.adminSonicDuplicates(signal),
  });
}

/**
 * Admin: edit metadata, replace cover, delete. All three invalidate the admin
 * track list plus the wider catalog — a track is cached independently
 * everywhere it's shown, so e.g. delete would otherwise leave it playable elsewhere.
 */
export function useTrackMutations() {
  const client = useAuth((s) => s.client);
  const qc = useQueryClient();
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['admin', 'tracks'] });
    invalidateCatalog(qc);
  };

  const update = useMutation({
    mutationFn: (p: { id: string; edit: TrackEdit }) => client!.adminUpdateTrack(p.id, p.edit),
    onSuccess: invalidate,
  });

  const bulkUpdate = useMutation({
    mutationFn: (p: { ids: string[]; edit: TrackEdit }) => client!.adminBulkUpdateTracks(p.ids, p.edit),
    onSuccess: invalidate,
  });

  const uploadCover = useMutation({
    mutationFn: (p: { id: string; uri: string; mime?: string }) =>
      client!.adminSetTrackCover(p.id, p.uri, p.mime),
    onSuccess: invalidate,
  });

  // One request per track (the server's per-track cover endpoint), one refresh at the end.
  const bulkCover = useMutation({
    mutationFn: async (p: { ids: string[]; uri: string; mime?: string }) => {
      for (const id of p.ids) await client!.adminSetTrackCover(id, p.uri, p.mime);
    },
    onSettled: invalidate,
  });

  const remove = useMutation({
    mutationFn: (id: string) => client!.adminDeleteTrack(id),
    onSuccess: () => {
      invalidate();
      qc.invalidateQueries({ queryKey: qk.libraryStats });
    },
  });

  return { update, bulkUpdate, uploadCover, bulkCover, remove };
}
