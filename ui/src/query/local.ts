import { useCallback, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/store';
import { ImmerleApiError } from '../api/immerle/types';
import { runPool, UploadItem } from '../utils/folderUpload';
import { qk } from './keys';

/** Hooks for the "local" library: the tracks the user uploaded from the web UI. */

export function useLocalSongs() {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: qk.local,
    enabled: !!client,
    queryFn: ({ signal }) => client!.listLocalSongs(signal),
  });
}

/** Files uploaded in parallel: enough to hide per-request latency, gentle on the server. */
const UPLOAD_CONCURRENCY = 4;

export interface UploadState {
  running: boolean;
  cancelled: boolean;
  total: number;
  done: number;
  /** Non-audio files left out of the batch (cover.jpg, .DS_Store, .itl…). */
  skipped: number;
  uploaded: number;
  duplicates: number;
  failed: { path: string; reason: string }[];
  /** In-flight files by relative path: bytes sent so far and file size. */
  active: Record<string, { loaded: number; size: number }>;
  bytesTotal: number;
  bytesDone: number;
}

/**
 * Upload a batch of audio files (a whole folder, possibly thousands of files)
 * a few at a time. Each File is streamed by the browser, never read into
 * memory. One failed file doesn't stop the batch; duplicates (already in the
 * library) are counted apart. Refreshes the library once at the end.
 */
export function useBulkUpload() {
  const client = useAuth((s) => s.client);
  const qc = useQueryClient();
  const [state, setState] = useState<UploadState | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  const start = useCallback(
    async (items: UploadItem[], skipped: number) => {
      if (ctrl.current || !client) return;
      const c = (ctrl.current = new AbortController());
      const patch = (f: (s: UploadState) => Partial<UploadState>) => setState((s) => s && { ...s, ...f(s) });
      setState({
        running: true,
        cancelled: false,
        total: items.length,
        done: 0,
        skipped,
        uploaded: 0,
        duplicates: 0,
        failed: [],
        active: {},
        bytesTotal: items.reduce((n, i) => n + i.file.size, 0),
        bytesDone: 0,
      });
      await runPool(
        items,
        UPLOAD_CONCURRENCY,
        async ({ file, path }) => {
          const setActive = (loaded: number) => patch((s) => ({ active: { ...s.active, [path]: { loaded: Math.min(loaded, file.size), size: file.size } } }));
          setActive(0);
          let outcome: (s: UploadState) => Partial<UploadState>;
          try {
            await client.uploadTrack(file, c.signal, { path, onProgress: setActive });
            outcome = (s) => ({ uploaded: s.uploaded + 1 });
          } catch (e) {
            if (c.signal.aborted) outcome = () => ({});
            else if (e instanceof ImmerleApiError && e.code === 'duplicate') outcome = (s) => ({ duplicates: s.duplicates + 1 });
            else outcome = (s) => ({ failed: [...s.failed, { path, reason: e instanceof Error ? e.message : String(e) }] });
          }
          patch((s) => {
            const { [path]: _, ...active } = s.active;
            const done = c.signal.aborted ? {} : { done: s.done + 1, bytesDone: s.bytesDone + file.size };
            return { active, ...done, ...outcome(s) };
          });
        },
        c.signal,
      );
      ctrl.current = null;
      patch(() => ({ running: false, cancelled: c.signal.aborted, active: {} }));
      // New tracks can touch any album/artist/genre list, not just "local".
      await qc.invalidateQueries();
    },
    [client, qc],
  );

  return {
    state,
    start,
    cancel: () => ctrl.current?.abort(),
    dismiss: () => setState(null),
  };
}

export function useRenameTrack() {
  const client = useAuth((s) => s.client);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => client!.renameTrack(id, title),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.local }),
  });
}

export function useSetTrackCover() {
  const client = useAuth((s) => s.client);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, image }: { id: string; image: File }) => client!.setTrackCover(id, image),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.local }),
  });
}

export function useDeleteTrack() {
  const client = useAuth((s) => s.client);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => client!.deleteTrack(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.local }),
  });
}
