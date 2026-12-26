import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { FlashList } from '@shopify/flash-list';
import { heading } from '../../src/utils/heading';
import { LinkPressable } from '../../src/components/LinkPressable';
import { useAllAlbums, useArtists, useGenres } from '../../src/query/library';
import { Album, Artist, Genre } from '../../src/api/subsonic/types';
import { AlbumCard } from '../../src/components/AlbumCard';
import { CoverArt } from '../../src/components/CoverArt';
import { LIBRARY_SECTIONS, LibraryNav, LibrarySection } from '../../src/components/LibraryNav';
import { EmptyState, ErrorState, Field, Loading } from '../../src/components/ui';
import { useColors } from '../../src/theme/colors';
import { WIDE_BREAKPOINT } from '../../src/theme/layout';
import { useT } from '../../src/i18n/store';
import { useWebTitle } from '../../src/utils/documentTitle';
import { text } from '../../src/theme/text';

const GAP = 16;

/** The whole library, one kind at a time: /library/albums, /artists, /genres. */
export default function Library() {
  const t = useT();
  const { section } = useLocalSearchParams<{ section: string }>();
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  const known = LIBRARY_SECTIONS.includes(section as LibrarySection);
  const title = known ? t(`library.${section}`) : '';
  useWebTitle(title);

  if (!known) return <Redirect href="/library/albums" />;
  return (
    <>
      <Stack.Screen options={{ title: wide ? title : t('components.sidebar.library') }} />
      <View className="flex-1 bg-background">
        {/* On desktop these live in the sidebar. */}
        {wide ? <Text {...heading(1)} className={`px-4 pb-2 pt-5 ${text.page}`}>{title}</Text> : <LibraryNav withPlaylists />}
        {section === 'albums' ? <Albums /> : section === 'artists' ? <Artists /> : <Genres />}
      </View>
    </>
  );
}

/** Columns that fill the available width, measured: the sidebar takes part of the window. */
function useGrid(minWidth: number) {
  const [width, setWidth] = useState(0);
  const columns = Math.max(2, Math.floor((width - GAP) / (minWidth + GAP)));
  return {
    columns,
    itemWidth: Math.floor((width - GAP * (columns + 1)) / columns),
    ready: width > 0,
    onLayout: (e: { nativeEvent: { layout: { width: number } } }) => setWidth(e.nativeEvent.layout.width),
  };
}

const ALBUM_SORTS = ['alphabeticalByName', 'alphabeticalByArtist', 'newest'] as const;

function Albums() {
  const t = useT();
  const colors = useColors();
  const [sort, setSort] = useState<(typeof ALBUM_SORTS)[number]>('alphabeticalByName');
  const q = useAllAlbums(sort);
  const grid = useGrid(150);
  const albums = q.data?.pages.flat() ?? [];

  return (
    <View className="flex-1" onLayout={grid.onLayout}>
      {/* Plain text, not chips: chips switch sections. */}
      <View className="flex-row flex-wrap gap-5 px-4 pb-4 pt-1">
        {ALBUM_SORTS.map((s) => (
          <Pressable key={s} onPress={() => setSort(s)} hitSlop={8} accessibilityRole="button" aria-pressed={s === sort} className="web:hover:brightness-hover active:opacity-60">
            <Text className={`text-sm ${s === sort ? 'font-semibold text-foreground' : 'text-muted'}`}>{t(`library.sort.${s}`)}</Text>
          </Pressable>
        ))}
      </View>
      {q.isLoading || !grid.ready ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState message={t('library.loadError')} onRetry={q.refetch} />
      ) : (
        <FlashList<Album>
          key={grid.columns}
          data={albums}
          numColumns={grid.columns}
          keyExtractor={(a) => a.id}
          estimatedItemSize={grid.itemWidth + 60}
          renderItem={({ item }) => (
            <View style={{ paddingLeft: GAP }}>
              <AlbumCard album={item} width={grid.itemWidth} />
            </View>
          )}
          ListEmptyComponent={<EmptyState icon="albums-outline" title={t('library.empty')} subtitle={t('library.emptySubtitle')} />}
          ListFooterComponent={q.isFetchingNextPage ? <ActivityIndicator color={colors.muted} /> : null}
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
          onEndReachedThreshold={1}
          contentContainerStyle={{ paddingBottom: 24, paddingRight: GAP }}
        />
      )}
    </View>
  );
}

function Artists() {
  const t = useT();
  const q = useArtists();
  const grid = useGrid(130);
  const [filter, setFilter] = useState('');
  const needle = filter.trim().toLowerCase();
  const artists = useMemo(() => (q.data ?? []).filter((a) => a.name.toLowerCase().includes(needle)), [q.data, needle]);

  return (
    <View className="flex-1" onLayout={grid.onLayout}>
      <View className="w-full max-w-sm px-4 pb-4">
        <Field icon="search" placeholder={t('library.filterArtists')} value={filter} onChangeText={setFilter} autoCapitalize="none" autoCorrect={false} />
      </View>
      {q.isLoading || !grid.ready ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState message={t('library.loadError')} onRetry={q.refetch} />
      ) : (
        <FlashList<Artist>
          key={grid.columns}
          data={artists}
          numColumns={grid.columns}
          keyExtractor={(a) => a.id}
          estimatedItemSize={grid.itemWidth + 60}
          renderItem={({ item }) => (
            <LinkPressable
              href={`/artist/${item.id}`}
              style={{ paddingLeft: GAP, width: grid.itemWidth + GAP }}
              className="mb-5 web:hover:brightness-hover active:opacity-70"
            >
              <CoverArt coverArt={item.coverArt} size={grid.itemWidth} rounded="rounded-full" fallbackIcon="person" fallbackName={item.name} />
              <Text numberOfLines={1} className="mt-2 text-center text-sm font-semibold text-foreground">{item.name}</Text>
              <Text numberOfLines={1} className="text-center text-xs text-muted">{t('media.artist.albumCount', { count: item.albumCount ?? 0 })}</Text>
            </LinkPressable>
          )}
          ListEmptyComponent={
            needle ? <EmptyState icon="search" title={t('components.search.noResults')} /> : <EmptyState icon="people-outline" title={t('library.empty')} subtitle={t('library.emptySubtitle')} />
          }
          contentContainerStyle={{ paddingBottom: 24, paddingRight: GAP }}
        />
      )}
    </View>
  );
}

function Genres() {
  const t = useT();
  const q = useGenres();
  const grid = useGrid(200);

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState message={t('library.loadError')} onRetry={q.refetch} />;
  return (
    <View className="flex-1" onLayout={grid.onLayout}>
      {grid.ready ? (
        <FlashList<Genre>
          key={grid.columns}
          data={q.data}
          numColumns={grid.columns}
          keyExtractor={(g) => g.value}
          estimatedItemSize={88}
          renderItem={({ item }) => (
            <View style={{ paddingLeft: GAP, paddingBottom: GAP }}>
              <LinkPressable
                href={`/genre/${encodeURIComponent(item.value)}`}
                style={{ width: grid.itemWidth }}
                className="rounded-xl bg-surface px-4 py-4 web:hover:brightness-hover active:opacity-70"
              >
                <Text numberOfLines={1} className="text-base font-bold text-foreground">{item.value}</Text>
                <Text numberOfLines={1} className="pt-1 text-xs text-muted">
                  {t('media.album.trackCount', { count: item.songCount })}
                </Text>
              </LinkPressable>
            </View>
          )}
          ListEmptyComponent={<EmptyState icon="pricetags-outline" title={t('library.empty')} subtitle={t('library.noGenres')} />}
          contentContainerStyle={{ paddingBottom: 24, paddingRight: GAP }}
        />
      ) : null}
    </View>
  );
}
