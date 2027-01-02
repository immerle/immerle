import { InfiniteData, keepPreviousData, QueryClient, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../auth/store';
import type { RadioPage, RadioStationList } from '../api/immerleApi';
import { RadioImport, RadioSearch, RadioStation } from '../api/immerle/types';
import { qk } from './keys';

type StationBody = { name: string; streamUrl: string; homepageUrl?: string; coverUrl?: string };

export function useRadioStations() {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: qk.radio,
    enabled: !!client && client.isFeatureEnabled('internetRadio'),
    queryFn: ({ signal }) => client!.listRadioStations(signal),
  });
}

export function useRadioMutations() {
  const client = useAuth((s) => s.client);
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: qk.radio });
  const create = useMutation({ mutationFn: (b: StationBody) => client!.createRadioStation(b), onSuccess: invalidate });
  const update = useMutation({
    mutationFn: (v: { id: string } & StationBody) => client!.updateRadioStation(v.id, v),
    onSuccess: invalidate,
  });
  const remove = useMutation({ mutationFn: (id: string) => client!.deleteRadioStation(id), onSuccess: invalidate });
  return { create, update, remove };
}

export function useRadioCountries(catalogue: boolean) {
  const client = useAuth((s) => s.client);
  return useQuery({ queryKey: qk.radioCountries, enabled: !!client && catalogue, queryFn: ({ signal }) => client!.getRadioCountries(signal) });
}

/** The radio catalogue stays on its site: only the pages that are shown come here. */
export function useRadioSearch(search: RadioSearch) {
  const client = useAuth((s) => s.client);
  return useInfiniteQuery({
    queryKey: [...qk.radioSearches, search],
    enabled: !!client,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => client!.searchRadio(search, pageParam, signal),
    getNextPageParam: (last) => last.next,
    placeholderData: keepPreviousData,
  });
}

/** The station with this id, or undefined when it is not one (a playing radio is
 * a fake Song that only carries the id). */
export function useRadioStation(id: string): RadioStation | undefined {
  const client = useAuth((s) => s.client);
  const kept = useRadioStations().data?.stations.find((s) => s.id === id);
  const other = useQuery({
    queryKey: qk.radioStation(id),
    enabled: !!client && !kept && id.startsWith('builtin:'),
    queryFn: ({ signal }) => client!.getRadioStation(id, signal),
  });
  return kept ?? other.data;
}

type Pages = InfiniteData<RadioPage>;

/** Keep a station, or not, everywhere it is shown. */
function setLiked(qc: QueryClient, station: RadioStation, liked: boolean) {
  const next = { ...station, liked, likedAt: liked ? new Date().toISOString() : undefined };
  const swap = (s: RadioStation) => (s.id === station.id ? next : s);
  qc.setQueryData<RadioStationList>(qk.radio, (list) => {
    if (!list) return list;
    if (!list.stations.some((s) => s.id === station.id)) return { ...list, stations: [...list.stations, next] };
    // Out of "My stations", one of the catalogue is not of this server any more.
    const gone = !liked && station.builtin && !station.shared && list.catalogue;
    return { ...list, stations: gone ? list.stations.filter((s) => s.id !== station.id) : list.stations.map(swap) };
  });
  qc.setQueriesData<Pages>({ queryKey: qk.radioSearches }, (all) => all && { ...all, pages: all.pages.map((p) => ({ ...p, stations: p.stations.map(swap) })) });
  qc.setQueryData<RadioStation>(qk.radioStation(station.id), next);
}

/** Like / unlike a station, optimistically. */
export function useRadioLike() {
  const client = useAuth((s) => s.client);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { station: RadioStation; liked: boolean }) => client!.setRadioLiked(v.station.id, v.liked),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: qk.radio });
      setLiked(qc, v.station, v.liked);
    },
    onError: (_e, v) => {
      setLiked(qc, v.station, !v.liked);
      void qc.invalidateQueries({ queryKey: qk.radio });
    },
  });
}

// --- Stations an admin adds for everyone ---

export function useRadioImportPreview(what: RadioImport) {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: [...qk.radioImport, what],
    enabled: !!client,
    queryFn: ({ signal }) => client!.importRadio(what, true, signal),
    placeholderData: keepPreviousData,
  });
}

export function useRadioShare() {
  const client = useAuth((s) => s.client);
  const qc = useQueryClient();
  const onSuccess = () => Promise.all([qc.invalidateQueries({ queryKey: qk.radio }), qc.invalidateQueries({ queryKey: qk.radioImport })]);
  const add = useMutation({ mutationFn: (what: RadioImport) => client!.importRadio(what), onSuccess });
  const takeBack = useMutation({ mutationFn: (ids: string[]) => client!.unshareRadio(ids), onSuccess });
  return { add, takeBack };
}

// --- Admin toggle ---

export function useRadioAdmin() {
  const client = useAuth((s) => s.client);
  return useQuery({
    queryKey: qk.radioAdmin,
    enabled: !!client && client.has('internetRadio'),
    queryFn: ({ signal }) => client!.getRadioEnabled(signal),
  });
}

export function useSetRadio() {
  const client = useAuth((s) => s.client);
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (enabled: boolean) => client!.setRadioEnabled(enabled),
    onSuccess: (enabled) => qc.setQueryData(qk.radioAdmin, enabled),
  });
}
