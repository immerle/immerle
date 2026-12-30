import { useEffect } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { LinkPressable } from './LinkPressable';
import { anchorOf } from '../utils/menuAnchor';
import { useDebounced, useSearch } from '../query/search';
import { useToast } from '../stores/toast';
import { searchNav, useSearchUI } from '../search/store';
import { CoverArt } from './CoverArt';
import { PlaylistCover } from './PlaylistCover';
import { StationCover } from './StationCover';
import { TrackRow } from './TrackRow';
import { EmptyState, ErrorState, Loading } from './ui';
import { Ionicon } from './Ionicon';
import { usePlayer } from '../audio/store';
import { useAuth } from '../auth/store';
import { useTrackMenu } from './trackMenu';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';
import { autoPlaylistName } from '../i18n/autoPlaylists';
import { SearchHit } from '../api/immerle/catalog';

/** i18n key for a hit's type label, shown in its row's subtitle. */
const TYPE_LABEL_KEY: Record<SearchHit['type'], string> = {
  artist: 'components.search.typeArtist',
  album: 'components.search.typeAlbum',
  song: 'components.search.typeSong',
  playlist: 'components.search.typePlaylist',
  radio: 'components.search.typeRadio',
  spotifyPlaylist: 'components.search.typeSpotifyPlaylist',
};

/**
 * Live search results, shared by the web header popover and the mobile
 * full-screen overlay. When the query is empty it shows recent searches.
 *
 * Artists, albums, songs and public playlists render as one vertical,
 * keyboard-navigable list (↑/↓/Enter, driven by `SearchOverlay`), in the
 * relevance order the backend already ranked them in — no per-type
 * grouping. The result-type filter (see SearchTypeFilterButton, in the
 * search bar itself) is applied server-side, so hits are already scoped.
 * Selecting anything records the query as recent and dismisses the search.
 */
export function SearchResults({ onClose }: { onClose: () => void }) {
  const t = useT();
  const colors = useColors();
  const query = useSearchUI((s) => s.query);
  const recents = useSearchUI((s) => s.recents);
  const setQuery = useSearchUI((s) => s.setQuery);
  const addRecent = useSearchUI((s) => s.addRecent);
  const removeRecent = useSearchUI((s) => s.removeRecent);
  const clearRecents = useSearchUI((s) => s.clearRecents);
  const activeIndex = useSearchUI((s) => s.activeIndex);
  const typeFilter = useSearchUI((s) => s.typeFilter);
  const debounced = useDebounced(query, 250);
  const search = useSearch(debounced, typeFilter);
  const playSongs = usePlayer((s) => s.playSongs);
  const playRadio = usePlayer((s) => s.playRadio);
  const openMenu = useTrackMenu((s) => s.open);
  const client = useAuth((s) => s.client);

  const trimmed = debounced.trim();
  const hits = [...search.library, ...search.online];
  const songs = hits.filter((h) => h.type === 'song').map((h) => h.song);

  const select = (action: () => void) => {
    addRecent(trimmed);
    action();
    onClose();
  };

  const actionFor = (hit: SearchHit): (() => void) => {
    switch (hit.type) {
      case 'artist':
        return () => select(() => router.push(`/artist/${hit.artist.id}` as never));
      case 'album':
        return () => select(() => router.push(`/album/${hit.album.id}` as never));
      case 'playlist':
        return () => select(() => router.push(`/playlist/${hit.playlist.id}` as never));
      case 'song':
        return () => select(() => playSongs(songs, songs.indexOf(hit.song)));
      case 'radio':
        return () => select(() => playRadio({ id: hit.radio.id, name: hit.radio.name, streamUrl: hit.radio.streamUrl, hasCover: hit.radio.hasCover }));
      case 'spotifyPlaylist':
        return () =>
          select(() =>
            // A plain promise, not a mutation: select() closes (unmounts) the
            // search right away, which would drop a mutation's callbacks.
            client!
              .openSpotifyPlaylist(hit.spotify.id)
              .then((p) => router.push(`/playlist/${p.id}` as never))
              .catch(() => useToast.getState().error(t('components.search.spotifyOpenError'))),
          );
    }
  };

  // Publish the flat list for SearchOverlay's keyboard handler.
  useEffect(() => {
    const flat = hits.map(actionFor);
    searchNav.count = flat.length;
    searchNav.selectAt = (i) => flat[i]?.();
    return () => {
      searchNav.count = 0;
      searchNav.selectAt = () => {};
    };
  });

  // --- Empty query → recent searches -------------------------------------
  if (trimmed.length === 0) {
    if (recents.length === 0) {
      return <EmptyState icon="search" title={t('components.search.searchTitle')} subtitle={t('components.search.searchSubtitle')} />;
    }
    return (
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12 }}>
        <View className="flex-row items-center justify-between px-4 pb-1 pt-3">
          <Text className="text-base font-bold text-foreground">{t('components.search.recentSearches')}</Text>
          <Pressable
            onPress={clearRecents}
            accessibilityRole="button"
            accessibilityLabel={t('components.search.clearAllRecents')}
            className="rounded px-2 py-1 web:hover:bg-surface-alt active:bg-surface-alt"
          >
            <Text className="text-sm font-medium text-muted">{t('components.search.clearAll')}</Text>
          </Pressable>
        </View>
        {recents.map((r) => (
          <View key={r} className="flex-row items-center px-4 web:hover:bg-surface-alt active:bg-surface-alt">
            <Pressable
              onPress={() => setQuery(r)}
              className="flex-1 flex-row items-center gap-3 py-3"
            >
              <Ionicon name="time-outline" size={20} color={colors.muted} />
              <Text className="flex-1 text-base text-foreground">{r}</Text>
              <Ionicon name="arrow-forward-outline" size={16} color={colors.muted} />
            </Pressable>
            <Pressable
              onPress={() => removeRecent(r)}
              accessibilityRole="button"
              accessibilityLabel={t('components.search.removeRecent', { query: r })}
              hitSlop={8}
              className="ml-1 items-center justify-center rounded p-2 web:hover:bg-surface-alt active:bg-surface-alt"
            >
              <Ionicon name="close-outline" size={18} color={colors.muted} />
            </Pressable>
          </View>
        ))}
      </ScrollView>
    );
  }

  if (search.failed) return <ErrorState message={t('components.search.failed')} onRetry={search.retry} />;
  if (hits.length === 0) {
    if (search.loading || search.searchingOnline) {
      return <Loading label={search.loading ? undefined : t('components.search.searchingOnline')} />;
    }
    return <EmptyState icon="sad-outline" title={t('components.search.noResults')} subtitle={t('components.search.nothingFor', { query: trimmed })} />;
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 16 }}>
      {hits.map((hit, i) => (
        <View key={`${hit.type}:${i}`}>
          {i === search.library.length ? <SourceHeading title={t('components.search.online')} /> : null}
          <View className={activeIndex === i ? 'bg-surface-alt' : ''}>
            <SearchHitRow hit={hit} onPress={actionFor(hit)} onMore={hit.type === 'song' ? (e) => openMenu(hit.song, { anchor: anchorOf(e) }) : undefined} />
          </View>
        </View>
      ))}
      {search.searchingOnline ? (
        <View className="flex-row items-center gap-3 px-4 py-3">
          <ActivityIndicator size="small" color={colors.muted} />
          <Text className="text-sm text-muted">{t('components.search.searchingOnline')}</Text>
        </View>
      ) : search.onlineFailed ? (
        <Text className="px-4 py-3 text-sm text-muted">{t('components.search.onlineFailed')}</Text>
      ) : null}
    </ScrollView>
  );
}

function SourceHeading({ title }: { title: string }) {
  return <Text className="px-4 pb-1 pt-4 text-sm font-semibold text-muted">{title}</Text>;
}

function SearchHitRow({ hit, onPress, onMore }: { hit: SearchHit; onPress: () => void; onMore?: (e?: unknown) => void }) {
  const t = useT();
  const client = useAuth((s) => s.client);
  const typeLabel = t(TYPE_LABEL_KEY[hit.type]);
  switch (hit.type) {
    case 'song':
      return <TrackRow song={hit.song} typeLabel={typeLabel} onPress={onPress} onMore={onMore} />;
    case 'artist':
      return (
        <LinkPressable href={`/artist/${hit.artist.id}`} onPress={onPress} className="flex-row items-center gap-3 px-4 py-2 web:hover:bg-surface-alt active:bg-surface-alt">
          <CoverArt coverArt={hit.artist.coverArt} url={hit.artist.artistImageUrl} size={44} rounded="rounded-full" fallbackIcon="person" fallbackName={hit.artist.name} />
          <View className="flex-1">
            <Text numberOfLines={1} className="text-base font-medium text-foreground">
              {hit.artist.name}
            </Text>
            <Text numberOfLines={1} className="text-sm text-muted">
              {typeLabel}
            </Text>
          </View>
        </LinkPressable>
      );
    case 'album':
      return (
        <LinkPressable href={`/album/${hit.album.id}`} onPress={onPress} className="flex-row items-center gap-3 px-4 py-2 web:hover:bg-surface-alt active:bg-surface-alt">
          <CoverArt coverArt={hit.album.coverArt} size={44} />
          <View className="flex-1">
            <Text numberOfLines={1} className="text-base font-medium text-foreground">
              {hit.album.name}
            </Text>
            <Text numberOfLines={1} className="text-sm text-muted">
              {hit.album.artist ? `${typeLabel} · ${hit.album.artist}` : typeLabel}
            </Text>
          </View>
        </LinkPressable>
      );
    case 'playlist':
      return (
        <LinkPressable href={`/playlist/${hit.playlist.id}`} onPress={onPress} className="flex-row items-center gap-3 px-4 py-2 web:hover:bg-surface-alt active:bg-surface-alt">
          <PlaylistCover coverArt={hit.playlist.coverArt} covers={hit.playlist.coverArts ?? []} size={44} fallbackIcon="list" />
          <View className="flex-1">
            <Text numberOfLines={1} className="text-base font-medium text-foreground">
              {autoPlaylistName(t, hit.playlist.autoPlaylistKind, hit.playlist.name)}
            </Text>
            <Text numberOfLines={1} className="text-sm text-muted">
              {typeLabel}
            </Text>
          </View>
        </LinkPressable>
      );
    case 'spotifyPlaylist':
      return (
        <Pressable onPress={onPress} className="flex-row items-center gap-3 px-4 py-2 web:hover:bg-surface-alt active:bg-surface-alt">
          <CoverArt coverArt={hit.spotify.coverArt} size={44} fallbackIcon="logo-spotify" />
          <View className="flex-1">
            <Text numberOfLines={1} className="text-base font-medium text-foreground">
              {hit.spotify.name}
            </Text>
            <Text numberOfLines={1} className="text-sm text-muted">
              {hit.spotify.owner ? `${typeLabel} · ${hit.spotify.owner}` : typeLabel}
            </Text>
          </View>
        </Pressable>
      );
    case 'radio':
      return (
        <Pressable onPress={onPress} className="flex-row items-center gap-3 px-4 py-2 web:hover:bg-surface-alt active:bg-surface-alt">
          <StationCover uri={hit.radio.hasCover && client ? client.radioCoverUrl(hit.radio.id) : undefined} size={44} rounded={44 / 2} />
          <View className="flex-1">
            <Text numberOfLines={1} className="text-base font-medium text-foreground">
              {hit.radio.name}
            </Text>
            <Text numberOfLines={1} className="text-sm text-muted">
              {typeLabel}
            </Text>
          </View>
        </Pressable>
      );
  }
}
