import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { FlashList } from '@shopify/flash-list';
import { heading } from '../../src/utils/heading';
import { LinkPressable, TextLink } from '../../src/components/LinkPressable';
import { useAllAlbums, useAllSongs, useArtists, useGenres } from '../../src/query/library';
import { Album, Artist, Genre, Song } from '../../src/api/subsonic/types';
import { AlbumCard } from '../../src/components/AlbumCard';
import { CoverArt } from '../../src/components/CoverArt';
import { LIBRARY_SECTIONS, LibraryNav, LibrarySection } from '../../src/components/LibraryNav';
import { EmptyState, ErrorState, Field, Loading } from '../../src/components/ui';
import { useColors } from '../../src/theme/colors';
import { WIDE_BREAKPOINT } from '../../src/theme/layout';
import { useT } from '../../src/i18n/store';
import { useWebTitle } from '../../src/utils/documentTitle';
import { text } from '../../src/theme/text';
import { Cells, Column, ROW_CLASS, SortHeader, ViewToggle } from '../../src/components/SortableTable';
import { contextMenu } from '../../src/components/TrackRow';
import { useTrackMenu } from '../../src/components/trackMenu';
import { SelectBox, SelectionBar, useTrackSelection } from '../../src/components/TrackSelection';
import { useSectionView } from '../../src/stores/libraryView';
import { usePlayer } from '../../src/audio/store';
import { useDebounced } from '../../src/query/search';
import { formatDate, formatDuration } from '../../src/utils/format';
import { anchorOf } from '../../src/utils/menuAnchor';
import { nextSort, Sort, sortRows } from '../../src/utils/sortRows';
import { Initial, initialsOf, letterIndex } from '../../src/utils/letterIndex';
import { loadedRun } from '../../src/utils/loadedRun';
import { LetterStrip } from '../../src/components/LetterStrip';

const GAP = 16;

/** Shorter lists scroll fine without the letter strip. */
const STRIP_MIN_ROWS = 30;

/** Below this width, list rows keep only their main columns. */
const NARROW = 760;

/** The whole library, one kind at a time: /library/albums, /artists, /tracks, /genres. */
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
        {section === 'albums' ? <Albums /> : section === 'artists' ? <Artists /> : section === 'tracks' ? <Tracks /> : <Genres />}
      </View>
    </>
  );
}

/** The letter strip's index, on a phone, for a long list sorted by text: null otherwise. */
function useLetters(initials: Initial[] | null, desc: boolean, rows: number) {
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  return useMemo(() => (!wide && initials?.length && rows >= STRIP_MIN_ROWS ? letterIndex(initials, desc) : null), [wide, initials, desc, rows]);
}

/** Columns that fill the available width, measured: the sidebar takes part of the window. */
function useGrid(minWidth: number) {
  const [width, setWidth] = useState(0);
  const columns = Math.max(2, Math.floor((width - GAP) / (minWidth + GAP)));
  return {
    columns,
    itemWidth: Math.floor((width - GAP * (columns + 1)) / columns),
    ready: width > 0,
    narrow: width < NARROW,
    onLayout: (e: { nativeEvent: { layout: { width: number } } }) => setWidth(e.nativeEvent.layout.width),
  };
}

// The tiles' sort shortcuts; the list sorts by any column.
const ALBUM_SORTS: { label: string; sort: Sort }[] = [
  { label: 'alphabeticalByName', sort: { key: 'name', desc: false } },
  { label: 'alphabeticalByArtist', sort: { key: 'artist', desc: false } },
  { label: 'newest', sort: { key: 'created', desc: true } },
];

function albumCell(a: Album, key: string) {
  switch (key) {
    case 'cover':
      return <CoverArt coverArt={a.coverArt} size={36} rounded="rounded" fallbackName={a.name} />;
    case 'name':
      return <Text numberOfLines={1} className="text-sm text-foreground">{a.name}</Text>;
    case 'artist':
      return a.artist ?? '';
    case 'year':
      return a.year || '';
    case 'songCount':
      return a.songCount ?? '';
    case 'duration':
      return formatDuration(a.duration);
    case 'created':
      return formatDate(a.created);
    default:
      return a.playCount ?? '';
  }
}

function Albums() {
  const t = useT();
  const colors = useColors();
  const [view, setView] = useSectionView('albums');
  const q = useAllAlbums(view.sort);
  const grid = useGrid(150);
  const albums = q.items;
  const list = view.mode === 'list';
  const letters = useLetters(q.initials, view.sort.desc, albums.length);
  const listRef = useRef<FlashList<Album | undefined>>(null);
  const columns: Column[] = [
    { key: 'cover', label: '', width: 40, sortable: false },
    { key: 'name', label: t('library.column.album'), flex: 2 },
    { key: 'artist', label: t('library.column.artist'), flex: 1.5 },
    { key: 'year', label: t('library.column.year'), width: 64, align: 'right', wide: true },
    { key: 'songCount', label: t('library.column.tracks'), width: 96, align: 'right', wide: true },
    { key: 'duration', label: t('library.column.duration'), width: 72, align: 'right', wide: true },
    { key: 'created', label: t('library.column.added'), width: 112, wide: true },
    { key: 'playCount', label: t('library.column.plays'), width: 72, align: 'right', wide: true },
  ];
  return (
    <View className="flex-1" onLayout={grid.onLayout}>
      <View className="flex-row items-center gap-5 px-4 pb-4 pt-1">
        {/* Plain text, not chips: chips switch sections. */}
        <View className="flex-1 flex-row flex-wrap gap-5">
          {list
            ? null
            : ALBUM_SORTS.map(({ label, sort }) => {
                const on = sort.key === view.sort.key && sort.desc === view.sort.desc;
                return (
                  <Pressable key={label} onPress={() => setView({ sort })} hitSlop={8} accessibilityRole="button" aria-pressed={on} className="web:hover:brightness-hover active:opacity-60">
                    <Text className={`text-sm ${on ? 'font-semibold text-foreground' : 'text-muted'}`}>{t(`library.sort.${label}`)}</Text>
                  </Pressable>
                );
              })}
        </View>
        <ViewToggle mode={view.mode} onChange={(mode) => setView({ mode })} />
      </View>
      {list && grid.ready ? <SortHeader columns={columns} sort={view.sort} onSort={(k) => setView({ sort: nextSort(view.sort, k) })} narrow={grid.narrow} /> : null}
      {q.isLoading || !grid.ready ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState message={t('library.loadError')} onRetry={q.refetch} />
      ) : (
        <View className="flex-1">
          <FlashList<Album | undefined>
            ref={listRef}
            key={list ? 'list' : grid.columns}
            data={albums}
            numColumns={list ? 1 : grid.columns}
            // By position: a row not loaded yet has no id.
            keyExtractor={(_, i) => String(i)}
            estimatedItemSize={list ? 48 : grid.itemWidth + 60}
            renderItem={({ item }) =>
              list ? (
                item ? (
                  <LinkPressable href={`/album/${item.id}`} className={ROW_CLASS}>
                    <Cells columns={columns} narrow={grid.narrow} cell={(key) => albumCell(item, key)} />
                  </LinkPressable>
                ) : (
                  <View className={ROW_CLASS}>
                    <View className="h-9 w-9 rounded bg-surface-alt" />
                  </View>
                )
              ) : (
                <View style={{ paddingLeft: GAP }}>
                  {item ? <AlbumCard album={item} width={grid.itemWidth} /> : <TilePlaceholder width={grid.itemWidth} />}
                </View>
              )
            }
            ListEmptyComponent={<EmptyState icon="albums-outline" title={t('library.empty')} subtitle={t('library.emptySubtitle')} />}
            ListFooterComponent={q.isFetchingMore ? <ActivityIndicator color={colors.muted} /> : null}
            onEndReached={q.onEndReached}
            onEndReachedThreshold={1}
            onViewableItemsChanged={q.onViewableItemsChanged}
            contentContainerStyle={{ paddingBottom: 24, paddingRight: list ? 0 : GAP }}
            showsVerticalScrollIndicator={!letters}
          />
          {letters ? <LetterStrip index={letters} onJump={(index) => listRef.current?.scrollToIndex({ index, animated: false })} /> : null}
        </View>
      )}
    </View>
  );
}

/** An album tile whose page is not loaded yet, the size of an AlbumCard. */
function TilePlaceholder({ width }: { width: number }) {
  return (
    <View className="mb-4" style={{ width }}>
      <View className="rounded-xl bg-surface-alt" style={{ width, height: width }} />
      <Text className="mt-2 text-sm"> </Text>
      <Text className="text-xs"> </Text>
    </View>
  );
}

const BY_NAME: Sort = { key: 'name', desc: false };

function Artists() {
  const t = useT();
  const q = useArtists();
  const grid = useGrid(130);
  const [view, setView] = useSectionView('artists');
  const [filter, setFilter] = useState('');
  const needle = filter.trim().toLowerCase();
  const list = view.mode === 'list';
  // Tiles have no sort control. Sorted here rather than by the server, whose
  // byte order puts "björk" and "Émilie Simon" after Z.
  const sort = list ? view.sort : BY_NAME;
  const artists = useMemo(() => {
    const hits = (q.data ?? []).filter((a) => a.name.toLowerCase().includes(needle));
    return sortRows(hits, sort, (a, key) => (key === 'albumCount' ? a.albumCount : a.name));
  }, [q.data, needle, sort]);
  const initials = useMemo(() => (sort.key === 'name' && !needle ? initialsOf(artists.map((a) => a.name)) : null), [sort.key, needle, artists]);
  const letters = useLetters(initials, sort.desc, artists.length);
  const listRef = useRef<FlashList<Artist>>(null);
  const columns: Column[] = [
    { key: 'cover', label: '', width: 40, sortable: false },
    { key: 'name', label: t('library.column.artist'), flex: 3 },
    { key: 'albumCount', label: t('library.albums'), width: 80, align: 'right' },
  ];

  return (
    <View className="flex-1" onLayout={grid.onLayout}>
      <View className="flex-row items-center gap-4 px-4 pb-4">
        <View className="max-w-sm flex-1">
          <Field icon="search" placeholder={t('library.filterArtists')} value={filter} onChangeText={setFilter} autoCapitalize="none" autoCorrect={false} />
        </View>
        <View className="ml-auto">
          <ViewToggle mode={view.mode} onChange={(mode) => setView({ mode })} />
        </View>
      </View>
      {list && grid.ready ? <SortHeader columns={columns} sort={view.sort} onSort={(k) => setView({ sort: nextSort(view.sort, k) })} narrow={grid.narrow} /> : null}
      {q.isLoading || !grid.ready ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState message={t('library.loadError')} onRetry={q.refetch} />
      ) : (
        <View className="flex-1">
          <FlashList<Artist>
            ref={listRef}
            key={list ? 'list' : grid.columns}
            data={artists}
            numColumns={list ? 1 : grid.columns}
            keyExtractor={(a) => a.id}
            estimatedItemSize={list ? 48 : grid.itemWidth + 60}
            renderItem={({ item }) =>
              list ? (
                <LinkPressable href={`/artist/${item.id}`} className={ROW_CLASS}>
                  <Cells
                    columns={columns}
                    narrow={grid.narrow}
                    cell={(key) =>
                      key === 'cover' ? <CoverArt coverArt={item.coverArt} size={36} rounded="rounded-full" fallbackIcon="person" fallbackName={item.name} />
                      : key === 'name' ? <Text numberOfLines={1} className="text-sm text-foreground">{item.name}</Text>
                      : item.albumCount ?? 0
                    }
                  />
                </LinkPressable>
              ) : (
                <LinkPressable
                  href={`/artist/${item.id}`}
                  style={{ paddingLeft: GAP, width: grid.itemWidth + GAP }}
                  className="mb-5 web:hover:brightness-hover active:opacity-70"
                >
                  <CoverArt coverArt={item.coverArt} size={grid.itemWidth} rounded="rounded-full" fallbackIcon="person" fallbackName={item.name} />
                  <Text numberOfLines={1} className="mt-2 text-center text-sm font-semibold text-foreground">{item.name}</Text>
                  <Text numberOfLines={1} className="text-center text-xs text-muted">{t('media.artist.albumCount', { count: item.albumCount ?? 0 })}</Text>
                </LinkPressable>
              )
            }
            ListEmptyComponent={
              needle ? <EmptyState icon="search" title={t('components.search.noResults')} /> : <EmptyState icon="people-outline" title={t('library.empty')} subtitle={t('library.emptySubtitle')} />
            }
            contentContainerStyle={{ paddingBottom: 24, paddingRight: list ? 0 : GAP }}
            showsVerticalScrollIndicator={!letters}
          />
          {letters ? <LetterStrip index={letters} onJump={(index) => listRef.current?.scrollToIndex({ index, animated: false })} /> : null}
        </View>
      )}
    </View>
  );
}

function Genres() {
  const t = useT();
  const q = useGenres();
  const grid = useGrid(200);
  const [view, setView] = useSectionView('genres');
  const list = view.mode === 'list';
  const genres = useMemo(
    () => (list ? sortRows(q.data ?? [], view.sort, (g, key) => (key === 'songCount' ? g.songCount : key === 'albumCount' ? g.albumCount : g.value)) : q.data),
    [q.data, list, view.sort],
  );
  const columns: Column[] = [
    { key: 'name', label: t('library.column.genre'), flex: 3 },
    { key: 'albumCount', label: t('library.albums'), width: 80, align: 'right' },
    { key: 'songCount', label: t('library.tracks'), width: 96, align: 'right' },
  ];

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState message={t('library.loadError')} onRetry={q.refetch} />;
  return (
    <View className="flex-1" onLayout={grid.onLayout}>
      <View className="flex-row justify-end px-4 pb-4 pt-1">
        <ViewToggle mode={view.mode} onChange={(mode) => setView({ mode })} />
      </View>
      {list && grid.ready ? <SortHeader columns={columns} sort={view.sort} onSort={(k) => setView({ sort: nextSort(view.sort, k) })} narrow={grid.narrow} /> : null}
      {grid.ready ? (
        <FlashList<Genre>
          key={list ? 'list' : grid.columns}
          data={genres}
          numColumns={list ? 1 : grid.columns}
          keyExtractor={(g) => g.value}
          estimatedItemSize={list ? 44 : 88}
          renderItem={({ item }) =>
            list ? (
              <LinkPressable href={`/genre/${encodeURIComponent(item.value)}`} className={ROW_CLASS}>
                <Cells
                  columns={columns}
                  narrow={grid.narrow}
                  cell={(key) => (key === 'name' ? <Text numberOfLines={1} className="text-sm text-foreground">{item.value}</Text> : key === 'albumCount' ? item.albumCount ?? 0 : item.songCount)}
                />
              </LinkPressable>
            ) : (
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
            )
          }
          ListEmptyComponent={<EmptyState icon="pricetags-outline" title={t('library.empty')} subtitle={t('library.noGenres')} />}
          contentContainerStyle={{ paddingBottom: 24, paddingRight: list ? 0 : GAP }}
        />
      ) : null}
    </View>
  );
}

/** Every track of the library, sorted and filtered by the server, a page at a time. */
function Tracks() {
  const t = useT();
  const colors = useColors();
  const grid = useGrid(150);
  const [view, setView] = useSectionView('tracks');
  const [filter, setFilter] = useState('');
  const query = useDebounced(filter.trim());
  const q = useAllSongs(view.sort, query);
  const songs = q.items;
  const letters = useLetters(q.initials, view.sort.desc, songs.length);
  const listRef = useRef<FlashList<Song | undefined>>(null);
  const playSongs = usePlayer((s) => s.playSongs);
  const current = usePlayer((s) => (s.index >= 0 ? s.songs[s.index]?.id : undefined));
  const openMenu = useTrackMenu((s) => s.open);
  const selection = useTrackSelection(songs);
  const play = useCallback(
    (index: number) => {
      const { run, at } = loadedRun(songs, index);
      playSongs(run, at);
    },
    [songs, playSongs],
  );
  const columns: Column[] = [
    ...(selection.active ? [{ key: 'select', label: '', width: 24, sortable: false } as Column] : []),
    { key: 'track', label: '#', width: 32, align: 'right', wide: true },
    { key: 'title', label: t('library.column.title'), flex: 2 },
    { key: 'artist', label: t('library.column.artist'), flex: 1.5 },
    { key: 'album', label: t('library.column.album'), flex: 1.5, wide: true },
    { key: 'year', label: t('library.column.year'), width: 64, align: 'right', wide: true },
    { key: 'genre', label: t('library.column.genre'), width: 96, wide: true },
    { key: 'duration', label: t('library.column.duration'), width: 72, align: 'right' },
    { key: 'playCount', label: t('library.column.plays'), width: 72, align: 'right', wide: true },
    { key: 'created', label: t('library.column.added'), width: 108, wide: true },
  ];

  const renderItem = useCallback(
    ({ item, index }: { item: Song | undefined; index: number }) => {
      if (!item) {
        return (
          <View className={ROW_CLASS}>
            <View className="h-3 w-1/3 rounded bg-surface-alt" />
          </View>
        );
      }
      const active = item.id === current;
      const checked = selection.selected.has(item.id);
      const more = (e?: unknown) =>
        openMenu(item, {
          anchor: anchorOf(e),
          onSelect: selection.enabled && !selection.active ? () => selection.start(index) : undefined,
          editIds: selection.editIds(item.id),
        });
      return (
        // shortcut: queues the loaded rows around this one, not the whole library; page in the rest on demand if 20k-track queues are wanted.
        <Pressable
          onPress={(e) => selection.press(index, e) || play(index)}
          onLongPress={() => more()}
          {...contextMenu(more)}
          aria-selected={selection.active ? checked : undefined}
          className={`${ROW_CLASS} ${checked ? 'bg-primary/10' : ''}`}
        >
          <Cells
            columns={columns}
            narrow={grid.narrow}
            cell={(key) =>
              key === 'select' ? <SelectBox checked={checked} />
              : key === 'title' ? <Text numberOfLines={1} className={`text-sm ${active ? 'font-semibold text-primary' : 'text-foreground'}`}>{item.title}</Text>
              // On a phone the artist fills half the row: a link there would steal the tap that plays.
              : key === 'artist' ? <TextLink numberOfLines={1} className="text-sm text-muted" href={item.artistId && !grid.narrow ? `/artist/${item.artistId}` : undefined}>{item.artist ?? ''}</TextLink>
              : key === 'album' ? <TextLink numberOfLines={1} className="text-sm text-muted" href={item.albumId ? `/album/${item.albumId}` : undefined}>{item.album ?? ''}</TextLink>
              : key === 'track' ? item.track || ''
              : key === 'year' ? item.year || ''
              : key === 'genre' ? item.genre ?? ''
              : key === 'duration' ? formatDuration(item.duration)
              : key === 'playCount' ? item.playCount ?? ''
              : formatDate(item.created)
            }
          />
        </Pressable>
      );
    },
    // columns only changes with the language, which remounts the screen anyway.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current, grid.narrow, play, openMenu, selection],
  );

  return (
    <View className="flex-1" onLayout={grid.onLayout}>
      <View className="w-full max-w-sm px-4 pb-4">
        <Field icon="search" placeholder={t('library.filterTracks')} value={filter} onChangeText={setFilter} autoCapitalize="none" autoCorrect={false} />
      </View>
      <SelectionBar selection={selection} />
      {grid.ready ? <SortHeader columns={columns} sort={view.sort} onSort={(k) => setView({ sort: nextSort(view.sort, k) })} narrow={grid.narrow} /> : null}
      {q.isLoading || !grid.ready ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState message={t('library.loadError')} onRetry={q.refetch} />
      ) : (
        <View className="flex-1">
          <FlashList<Song | undefined>
            ref={listRef}
            data={songs}
            // By position: a row not loaded yet has no id.
            keyExtractor={(_, i) => String(i)}
            renderItem={renderItem}
            // Rows are only drawn again when this changes: it follows the active track.
            extraData={renderItem}
            estimatedItemSize={44}
            ListEmptyComponent={
              query ? <EmptyState icon="search" title={t('components.search.noResults')} /> : <EmptyState icon="musical-notes-outline" title={t('library.empty')} subtitle={t('library.emptySubtitle')} />
            }
            ListFooterComponent={q.isFetchingMore ? <ActivityIndicator color={colors.muted} /> : null}
            onEndReached={q.onEndReached}
            onEndReachedThreshold={1}
            onViewableItemsChanged={q.onViewableItemsChanged}
            contentContainerStyle={{ paddingBottom: 24 }}
            showsVerticalScrollIndicator={!letters}
          />
          {letters ? <LetterStrip index={letters} onJump={(index) => listRef.current?.scrollToIndex({ index, animated: false })} /> : null}
        </View>
      )}
    </View>
  );
}
